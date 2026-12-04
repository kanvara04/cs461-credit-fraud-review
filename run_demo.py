"""Windows-friendly local launcher. Installs into this project's own environment."""
from __future__ import annotations

import hashlib
import json
import os
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import venv
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def main():
    if sys.version_info < (3, 10):
        raise SystemExit('Please install Python 3.12, then open START_WINDOWS.bat again.')
    environment = ROOT / 'venv'
    python = environment / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')
    if not python.is_file():
        print('Creating the project Python environment...', flush=True)
        venv.EnvBuilder(with_pip=True).create(environment)
    requirements_hash = hashlib.sha256((ROOT / 'requirements.txt').read_bytes()).hexdigest()
    stamp = environment / 'installed_requirements.sha256'
    if not stamp.is_file() or stamp.read_text().strip() != requirements_hash:
        print('Installing dependencies. The first run needs an internet connection.', flush=True)
        subprocess.run([str(python), '-m', 'pip', 'install', '-r', str(ROOT / 'requirements.txt')], check=True)
        stamp.write_text(requirements_hash, encoding='ascii')

    from verify_model import signature
    report_path = ROOT / 'evidence' / 'inference_verification.json'
    try:
        report = json.loads(report_path.read_text())
        verified = report['verification']['passed'] and report['signature'] == signature()
    except (OSError, ValueError, KeyError, TypeError):
        verified = False
    if not verified:
        print('Verifying model predictions against 1,000 reference rows...', flush=True)
        subprocess.run([str(python), str(ROOT / 'verify_model.py')], check=True, cwd=ROOT)

    port = None
    for candidate in range(8000, 8010):
        with socket.socket() as test:
            try:
                test.bind(('127.0.0.1', candidate))
                port = candidate
                break
            except OSError:
                continue
    if port is None:
        raise SystemExit('Ports 8000-8009 are already in use. Close an earlier demo and try again.')
    url = f'http://127.0.0.1:{port}'
    print('Starting Credit Fraud Review at', url, flush=True)
    print('Keep this window open. Press Ctrl+C here to stop the app.', flush=True)
    server = subprocess.Popen([str(python), '-m', 'uvicorn', 'app:app', '--host', '127.0.0.1', '--port', str(port)], cwd=ROOT)

    def open_when_ready():
        # Readiness checks stay on the local machine, including when a system proxy is set.
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        for attempt in range(120):
            if server.poll() is not None:
                print('The web server stopped. Keep this window open and share the last error above.', flush=True)
                return
            try:
                with opener.open(url + '/api/health', timeout=2) as response:
                    if response.status == 200:
                        shortcut = ROOT / 'OPEN_WEB.url'
                        shortcut.write_text('[InternetShortcut]\nURL=' + url + '\n', encoding='ascii')
                        print('\nWEB READY: ' + url, flush=True)
                        print('If the browser does not open, double-click OPEN_WEB.url in this folder.', flush=True)
                        webbrowser.open(url)
                        return
            except (OSError, urllib.error.URLError):
                pass
            time.sleep(1)
        print('Open this address in your browser when the server is ready:', url, flush=True)

    threading.Thread(target=open_when_ready, daemon=True).start()
    try:
        result = server.wait()
        if result:
            raise SystemExit(result)
    except KeyboardInterrupt:
        server.terminate()
        try:
            server.wait(timeout=5)
        except subprocess.TimeoutExpired:
            server.kill()


if __name__ == '__main__':
    try:
        main()
    except subprocess.CalledProcessError as exc:
        print('\nA setup or verification step failed. Copy the last error message for troubleshooting.', flush=True)
        raise SystemExit(exc.returncode)
