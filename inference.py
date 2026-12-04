"""Frozen AE-SAD inference. No fitting, training, or threshold selection here."""
from __future__ import annotations

import io
import json
import threading
from pathlib import Path

import joblib
import numpy as np
import pandas as pd


class InputError(ValueError):
    pass


class FraudEngine:
    MAX_ROWS = 10_000
    MAX_BYTES = 20 * 1024 * 1024

    def __init__(self, assets: Path):
        self.assets = assets.resolve()
        self.config = json.loads((self.assets / 'deployment_config.json').read_text(encoding='utf-8-sig'))
        self.features = list(self.config['features'])
        self.threshold = float(self.config['threshold'])
        if self.config['score'] != 'MSE' or self.config['alert_rule'] != '>=':
            raise ValueError('This app requires the supplied MSE / >= decision rule')
        self.prep = joblib.load(self._asset(self.config['preprocessing_file']))
        if self.features != list(self.prep['features']):
            raise ValueError('Feature order differs between config and preprocessing')
        import tensorflow as tf
        self.tf_version = tf.__version__
        self.model = tf.keras.models.load_model(self._asset(self.config['model_file']), compile=False)
        if self.model.input_shape[-1] != len(self.features) or self.model.output_shape[-1] != len(self.features):
            raise ValueError('Model shape differs from preprocessing')
        self.lock = threading.Lock()

    def _asset(self, name: str) -> Path:
        path = (self.assets / name).resolve()
        if not path.is_relative_to(self.assets) or not path.is_file():
            raise ValueError(f'Missing local model asset: {Path(name).name}')
        return path

    def read_csv(self, content: bytes) -> pd.DataFrame:
        if len(content) > self.MAX_BYTES:
            raise InputError('ไฟล์ใหญ่เกิน 20 MB กรุณาแบ่งเป็นไฟล์ตัวอย่างขนาดเล็ก')
        try:
            frame = pd.read_csv(io.BytesIO(content), encoding='utf-8-sig', nrows=self.MAX_ROWS + 1)
        except (ValueError, UnicodeError, pd.errors.ParserError) as exc:
            raise InputError('อ่าน CSV ไม่สำเร็จ กรุณาใช้ไฟล์ CSV แบบ UTF-8') from exc
        if frame.empty:
            raise InputError('ไฟล์นี้ยังไม่มีรายการธุรกรรม')
        if len(frame) > self.MAX_ROWS:
            raise InputError('รองรับสูงสุด 10,000 รายการต่อไฟล์ กรุณาแบ่งไฟล์ก่อน')
        return frame

    def validate_frame(self, frame: pd.DataFrame) -> pd.DataFrame:
        missing = [name for name in self.features if name not in frame.columns]
        if missing:
            suffix = f' และอีก {len(missing) - 6} ช่อง' if len(missing) > 6 else ''
            raise InputError('CSV ขาดช่องข้อมูล: ' + ', '.join(missing[:6]) + suffix)
        if len(frame) == 0 or len(frame) > self.MAX_ROWS:
            raise InputError('จำนวนรายการไม่อยู่ในช่วงที่รองรับ')
        try:
            x = frame.loc[:, self.features].apply(pd.to_numeric, errors='raise')
        except (TypeError, ValueError) as exc:
            raise InputError('ช่องข้อมูลของโมเดลต้องเป็นตัวเลขหรือค่าว่าง') from exc
        if np.isinf(x.to_numpy(dtype=float)).any():
            raise InputError('พบค่า Infinity ในข้อมูล กรุณาตรวจไฟล์ต้นทาง')
        for name in self.prep['log1p_columns']:
            if name not in self.features or (x[name].dropna() <= -1).any():
                raise InputError(f'ค่าใน {name} ไม่อยู่ในช่วงที่ตัวเตรียมข้อมูลรองรับ')
        if 'isFraud' in frame:
            labels = pd.to_numeric(frame['isFraud'], errors='coerce')
            if (frame['isFraud'].notna() & ~labels.isin([0, 1])).any():
                raise InputError('isFraud ต้องเป็น 0, 1 หรือค่าว่าง')
        return x

    def predict(self, frame: pd.DataFrame) -> list[dict]:
        frame = frame.reset_index(drop=True)
        x = self.validate_frame(frame)
        for name in self.prep['log1p_columns']:
            x[name] = np.log1p(x[name])
        imputer = self.prep['imputer']
        imputer_input = x if hasattr(imputer, 'feature_names_in_') else x.to_numpy()
        imputed = imputer.transform(imputer_input)
        scaler = self.prep['scaler']
        scaler_input = pd.DataFrame(imputed, columns=self.features) if hasattr(scaler, 'feature_names_in_') else imputed
        scaled = scaler.transform(scaler_input)
        if self.prep['clip']:
            scaled = np.clip(scaled, 0, 1)
        scaled = np.asarray(scaled, dtype=np.float32)
        if scaled.shape != (len(frame), len(self.features)) or not np.isfinite(scaled).all():
            raise InputError('ข้อมูลหลังเตรียมยังมีค่าที่ใช้ไม่ได้')
        with self.lock:
            reconstructed = self.model(scaled, training=False).numpy()
        errors = np.square(scaled - reconstructed)
        scores = np.mean(errors, axis=1)
        if not np.isfinite(scores).all():
            raise ValueError('Model returned non-finite scores')

        def number(value):
            try:
                value = float(value)
                return value if np.isfinite(value) else None
            except (TypeError, ValueError):
                return None

        records = []
        for i, row in frame.iterrows():
            label = number(row.get('isFraud'))
            if pd.notna(row.get('isFraud')) and label not in (0, 1):
                raise InputError('isFraud ต้องเป็น 0, 1 หรือค่าว่าง')
            top = np.argsort(errors[i])[-5:][::-1]
            transaction_id = row.get('TransactionID', i + 1)
            transaction_id = str(i + 1) if pd.isna(transaction_id) else str(transaction_id)
            records.append({
                'index': int(i), 'transaction_id': transaction_id,
                'amount': number(row.get('TransactionAmt')),
                'relative_time': number(row.get('TransactionDT')),
                'score': float(scores[i]), 'alert': bool(scores[i] >= self.threshold),
                'label': int(label) if label in (0, 1) else None,
                'reference_score': number(row.get('expected_score_mse')),
                'deviations': [{'feature': self.features[j], 'error': float(errors[i, j])} for j in top],
            })
        return records

    def verify_reference(self, records: list[dict]) -> dict | None:
        paired = [r for r in records if r['reference_score'] is not None]
        if not paired:
            return None
        differences = [abs(r['score'] - r['reference_score']) for r in paired]
        score_matches = sum(np.isclose(r['score'], r['reference_score'], rtol=1e-5, atol=1e-6) for r in paired)
        flag_matches = sum(r['alert'] == (r['reference_score'] >= self.threshold) for r in paired)
        return {
            'rows': len(paired), 'score_matches': int(score_matches), 'flag_matches': flag_matches,
            'max_absolute_error': float(max(differences)),
            'passed': bool(score_matches == len(paired) and flag_matches == len(paired)),
            'rtol': 1e-5, 'atol': 1e-6,
        }
