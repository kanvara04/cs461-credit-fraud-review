from pathlib import Path
import socket
import subprocess
import sys
import threading
import time

workspace=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(workspace))
import uvicorn
from app import app

listener=socket.socket();listener.bind(('127.0.0.1',0))
port=listener.getsockname()[1]
server=uvicorn.Server(uvicorn.Config(app,log_level='warning'))
thread=threading.Thread(target=server.run,kwargs={'sockets':[listener]},daemon=True);thread.start()
try:
    deadline=time.monotonic()+50
    while not server.started and time.monotonic()<deadline:
        if not thread.is_alive():raise RuntimeError('Startup failed')
        time.sleep(.2)
    assert server.started,'Startup timed out'
    completed=subprocess.run(['node',str(workspace/'tests/workflow_client.mjs'),f'http://127.0.0.1:{port}'],cwd=workspace,text=True,encoding='utf-8',capture_output=True,timeout=90)
    print(completed.stdout,flush=True)
    if completed.stderr:print(completed.stderr,file=sys.stderr,flush=True)
    assert completed.returncode==0,'UI-controller rehearsal did not pass'
finally:
    server.should_exit=True;thread.join(timeout=10)
