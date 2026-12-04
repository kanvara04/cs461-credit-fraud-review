"""Verify real inference against all 1,000 supplied reference scores."""
import hashlib
import importlib.metadata
import json
import platform
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def signature():
    names = ['inference.py', 'requirements.txt', 'assets/AE_SAD_lambda10_seed42.keras',
             'assets/preprocessing.joblib', 'assets/deployment_config.json', 'assets/demo_transactions.csv']
    return {name: hashlib.sha256((ROOT / name).read_bytes()).hexdigest() for name in names}


def main():
    from inference import FraudEngine
    engine = FraudEngine(ROOT / 'assets')
    frame = engine.read_csv((ROOT / 'assets' / 'demo_transactions.csv').read_bytes())
    records = engine.predict(frame)
    verification = engine.verify_reference(records)
    report = {
        'checked_at': datetime.now(timezone(timedelta(hours=7))).isoformat(),
        'python': platform.python_version(),
        'packages': {name: importlib.metadata.version(name) for name in ['tensorflow', 'scikit-learn', 'numpy', 'pandas', 'joblib']},
        'threshold': engine.threshold,
        'verification': verification,
        'signature': signature(),
    }
    (ROOT / 'evidence' / 'inference_verification.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
    if not verification or not verification['passed']:
        raise SystemExit('Verification failed. Keep the saved files and share evidence/inference_verification.json for review.')
    print('Model verified:', verification['rows'], 'reference transactions')
    print('Maximum absolute score difference:', verification['max_absolute_error'])
    print('Alert decisions matching:', verification['flag_matches'])


if __name__ == '__main__':
    main()
