"""Run the atlas and, when installed, its local model server."""
import os
import shutil
import signal
import socket
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
FRONT = ROOT / "web_app"
LLM = ROOT / ".llm"


def stop(process):
    if process.poll() is not None:
        return
    if os.name == "nt":
        subprocess.run(["taskkill", "/PID", str(process.pid), "/T", "/F"], capture_output=True)
    else:
        os.killpg(process.pid, signal.SIGTERM)
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait()


def main():
    npm = shutil.which("npm.cmd" if os.name == "nt" else "npm")
    node = shutil.which("node")
    if not npm or not node:
        raise SystemExit("Для интерфейса требуется Node.js с npm.")
    for port in (3000, 8001):
        with socket.socket() as sock:
            try:
                sock.bind(("127.0.0.1", port))
            except OSError:
                raise SystemExit(f"Порт {port} занят. Проверьте уже запущенные сервисы.")
    next_cli = FRONT / "node_modules/next/dist/bin/next"
    if not next_cli.is_file():
        subprocess.run([npm, "ci", "--no-audit", "--no-fund"], cwd=FRONT, check=True)
    processes = []
    model_process = None
    try:
        executable = LLM / "runtime" / ("llama-server.exe" if os.name == "nt" else "llama-server")
        model = LLM / "qwen3-4b-instruct.gguf"
        if not os.environ.get("BELSTAT_LLM_URL") and executable.is_file() and model.is_file():
            os.environ["BELSTAT_LLM_URL"] = "http://127.0.0.1:8087/v1"
            command = [str(executable), "-m", str(model), "--host", "127.0.0.1", "--port", "8087",
                       "--alias", "qwen3", "-c", "4096", "--parallel", "1",
                       "--n-gpu-layers", "auto", "--reasoning-budget", "0"]
            try:
                model_process = subprocess.Popen(command, cwd=executable.parent, start_new_session=os.name != "nt")
            except OSError as exc:
                print(f"Модель помощника не запустилась: {exc}", flush=True)
        for command, cwd in [
            ([sys.executable, "-m", "uvicorn", "belstat_backend.main:app", "--host", "127.0.0.1", "--port", "8001"], ROOT / "belstat_backend"),
            ([node, str(next_cli), "dev", "-H", "127.0.0.1", "-p", "3000"], FRONT),
        ]:
            processes.append(subprocess.Popen(command, cwd=cwd, start_new_session=os.name != "nt"))
        print("Атлас: http://127.0.0.1:3000   API: http://127.0.0.1:8001/docs", flush=True)
        while all(p.poll() is None for p in processes):
            time.sleep(0.5)
        return next((p.returncode or 1 for p in processes if p.returncode is not None), 1)
    except KeyboardInterrupt:
        return 0
    finally:
        for p in reversed(processes):
            stop(p)
        if model_process:
            stop(model_process)


if __name__ == "__main__":
    sys.exit(main())
