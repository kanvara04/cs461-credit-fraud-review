from __future__ import annotations

import asyncio
import csv
import io
import json
import logging
import secrets
import threading
import time
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, File, HTTPException, Query, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

ROOT = Path(__file__).resolve().parent
PRESETS = {
    'balanced': 'demo_balanced_46.csv',
    'natural': 'demo_natural_1000.csv',
    'unlabeled': 'demo_unlabeled_1000.csv',
}
engine = None
engine_error = None
datasets: dict[str, dict] = {}


@asynccontextmanager
async def lifespan(app):
    global engine, engine_error
    engine = None
    engine_error = None
    try:
        from inference import FraudEngine
        engine = await run_in_threadpool(FraudEngine, ROOT / 'assets')
    except Exception as exc:
        engine_error = type(exc).__name__ + ': ' + str(exc)
        logging.exception('Model startup failed')
    yield
    datasets.clear()


app = FastAPI(title='Credit Fraud Insights', version='3.1.0', lifespan=lifespan)
app.mount('/static', StaticFiles(directory=ROOT / 'static'), name='static')


def ready():
    if engine is None:
        raise HTTPException(503, 'โมเดลยังไม่พร้อม กรุณาตรวจหน้าต่างโปรแกรม')
    return engine


def get_dataset(dataset_id):
    dataset = datasets.get(dataset_id)
    if dataset is None:
        raise HTTPException(404, 'ชุดข้อมูลหมดอายุ กรุณาโหลดไฟล์อีกครั้ง')
    return dataset


def preset_file(kind):
    if kind not in PRESETS:
        raise HTTPException(422, 'ไม่พบชุดสาธิตที่เลือก')
    return ROOT / 'demo_files' / PRESETS[kind]


def create_dataset(content: bytes, filename: str, preset: str | None = None) -> dict:
    active_engine = ready()
    from inference import InputError
    try:
        frame = active_engine.read_csv(content)
        active_engine.validate_frame(frame)
    except InputError as exc:
        raise HTTPException(422, str(exc)) from exc
    if 'TransactionID' not in frame:
        frame.insert(0, 'TransactionID', [f'row-{i + 1}' for i in range(len(frame))])
    else:
        identifiers = frame['TransactionID'].astype(object)
        for index in frame.index[identifiers.isna()]:
            identifiers.loc[index] = f'row-{index + 1}'
        frame['TransactionID'] = identifiers
    if 'isFraud' in frame:
        normal = int((frame['isFraud'] == 0).sum())
        fraud = int((frame['isFraud'] == 1).sum())
    else:
        normal = fraud = 0
    now = time.monotonic()
    for key in list(datasets):
        if now - datasets[key]['created'] > 3600:
            datasets.pop(key, None)
    while len(datasets) >= 8:
        datasets.pop(next(iter(datasets)))
    token = secrets.token_urlsafe(20)
    dataset = {
        'id': token, 'filename': filename, 'frame': frame, 'records': [],
        'created': now, 'lock': threading.RLock(), 'generation': 0,
        'inference_calls': 0, 'preset': preset,
    }
    datasets[token] = dataset
    return {
        'id': token, 'filename': filename, 'total': len(frame), 'processed': 0,
        'has_labels': normal + fraud > 0, 'preset': preset,
        'class_counts': {'normal': normal, 'fraud': fraud, 'unknown': len(frame) - normal - fraud},
        'inference_mode': 'on_arrival', 'verification': None,
    }


def ensure_rows(dataset, end, batch_size=512):
    with dataset['lock']:
        target = min(end, len(dataset['frame']))
        while len(dataset['records']) < target:
            start = len(dataset['records'])
            stop = min(start + batch_size, target)
            began = time.perf_counter()
            records = ready().predict(dataset['frame'].iloc[start:stop])
            elapsed_ms = (time.perf_counter() - began) * 1000
            dataset['inference_calls'] += 1
            for record in records:
                record['index'] += start
                record['processing_ms'] = elapsed_ms
                record['batch_size'] = stop - start
            dataset['records'].extend(records)


@app.get('/')
def home():
    return FileResponse(ROOT / 'static' / 'index.html', headers={'Cache-Control': 'no-store'})


@app.get('/api/health')
def health():
    return {
        'ready': engine is not None, 'model': 'AE-SAD / lambda 10 / Seed 42 / 30 Epoch',
        'threshold': engine.threshold if engine else None,
        'feature_count': len(engine.features) if engine else None,
        'tensorflow_version': engine.tf_version if engine else None,
        'inference_mode': 'on_arrival', 'ui_version': 3, 'error': engine_error,
    }


@app.post('/api/datasets/demo')
def demo(kind: str = 'natural'):
    path = preset_file(kind)
    return create_dataset(path.read_bytes(), path.name, kind)


@app.post('/api/datasets')
async def upload(file: UploadFile = File(...)):
    active_engine = ready()
    try:
        content = await file.read(active_engine.MAX_BYTES + 1)
    finally:
        await file.close()
    if not (file.filename or '').lower().endswith('.csv'):
        raise HTTPException(422, 'กรุณาเลือกไฟล์ .csv')
    return await run_in_threadpool(create_dataset, content, Path(file.filename or 'uploaded.csv').name)


@app.get('/api/datasets/{dataset_id}/rows')
def rows(dataset_id: str):
    dataset = get_dataset(dataset_id)
    ensure_rows(dataset, len(dataset['frame']))
    return {
        'rows': dataset['records'],
        'verification': ready().verify_reference(dataset['records']),
        'inference_calls': dataset['inference_calls'],
    }


@app.post('/api/datasets/{dataset_id}/reset')
def reset_dataset(dataset_id: str):
    dataset = get_dataset(dataset_id)
    with dataset['lock']:
        dataset['generation'] += 1
        dataset['records'].clear()
        dataset['inference_calls'] = 0
    return {'processed': 0, 'inference_calls': 0}


@app.get('/api/datasets/{dataset_id}/status')
def dataset_status(dataset_id: str):
    dataset = get_dataset(dataset_id)
    with dataset['lock']:
        return {'total': len(dataset['frame']), 'processed': len(dataset['records']),
                'inference_calls': dataset['inference_calls']}


@app.get('/api/datasets/{dataset_id}/stream')
async def stream(dataset_id: str, request: Request,
                 offset: int = Query(0, ge=0), interval_ms: int = Query(100, ge=10, le=2000)):
    dataset = get_dataset(dataset_id)
    if offset > len(dataset['frame']):
        raise HTTPException(422, 'ตำแหน่งเริ่มต้นเกินจำนวนรายการ')
    generation = dataset['generation']

    async def events():
        try:
            for index in range(offset, len(dataset['frame'])):
                if await request.is_disconnected() or generation != dataset['generation']:
                    return
                # Each arriving row is transformed and inferred here, not when CSV is uploaded.
                await run_in_threadpool(ensure_rows, dataset, index + 1, 1)
                if generation != dataset['generation']:
                    return
                record = dataset['records'][index]
                yield 'event: transaction\nid: ' + str(index) + '\ndata: ' + json.dumps(record, ensure_ascii=False, allow_nan=False) + '\n\n'
                await asyncio.sleep(interval_ms / 1000)
            result = {'verification': ready().verify_reference(dataset['records']),
                      'inference_calls': dataset['inference_calls']}
            yield 'event: done\ndata: ' + json.dumps(result, allow_nan=False) + '\n\n'
        except Exception:
            logging.exception('Streaming inference failed')
            yield 'event: inference_error\ndata: ' + json.dumps(
                {'message': 'ประมวลผลรายการไม่สำเร็จ กรุณาดูข้อความในหน้าต่างโปรแกรม'},
                ensure_ascii=False) + '\n\n'

    return StreamingResponse(events(), media_type='text/event-stream',
                             headers={'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no'})


class TransactionRequest(BaseModel):
    transaction: dict


@app.post('/api/predict')
def predict(body: TransactionRequest):
    import pandas as pd
    from inference import InputError
    active_engine = ready()
    try:
        record = active_engine.predict(pd.DataFrame([body.transaction]))[0]
    except InputError as exc:
        raise HTTPException(422, str(exc)) from exc
    return {'model': 'AE_SAD_lambda10_seed42', 'threshold': active_engine.threshold, 'prediction': record}


@app.get('/api/template.csv')
def template():
    output = io.StringIO()
    csv.writer(output).writerow(['TransactionID', 'TransactionDT', *ready().features])
    return Response(output.getvalue(), media_type='text/csv',
                    headers={'Content-Disposition': 'attachment; filename=transaction_template.csv'})


@app.get('/api/demo.csv')
def demo_file(kind: str = 'natural'):
    path = preset_file(kind)
    return FileResponse(path, filename=path.name)


@app.get('/api/experiments')
def experiments():
    def read_csv(name):
        with (ROOT / 'evidence' / name).open(encoding='utf-8-sig', newline='') as handle:
            return list(csv.DictReader(handle))
    return {'validation': read_csv('validation_runs.csv'),
            'test': read_csv('AE_SAD_seed42_final_test.csv'),
            'paired': read_csv('paired_improvement.csv'),
            'history_normal': read_csv('AE_Normal_seed42_history.csv'),
            'history_sad': read_csv('AE_SAD_lambda10_seed42_history.csv')}
