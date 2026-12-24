"""Executed over authenticated SSH stdin, without a tunnel or public listener."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tempfile

FILES = {
    "backend.cjs", "bots.cjs", "cli.cjs", "daemon.cjs",
    "daemon-client.cjs", "delegations.cjs", "local.cjs", "service.cjs", "memory.cjs", "peers.cjs", "server-identity.cjs", "remote-channel.cjs",
    "worker.py", "remote-daemon.cjs", "remote-bootstrap.py", "nodes.cjs",
}


class OwnerCommandError(Exception):
    def __init__(self, error, uncertain=False):
        super().__init__(error)
        self.uncertain = uncertain


def private_dir(p):
    p.mkdir(mode=0o700, exist_ok=True)
    s = p.lstat()
    if not stat.S_ISDIR(s.st_mode) or s.st_uid != os.getuid() or s.st_mode & 0o077:
        raise ValueError("Remote runtime directory must be private and owned by the SSH user")


def digest(data):
    return hashlib.sha256(data).hexdigest()


def check(runtime, manifest):
    private_dir(runtime)
    for filename, expected in manifest.items():
        p = runtime / filename
        s = p.lstat()
        if not stat.S_ISREG(s.st_mode) or s.st_uid != os.getuid() or s.st_mode & 0o077:
            raise ValueError("Remote runtime contains an unsafe file")
        if digest(p.read_bytes()) != expected:
            raise ValueError("Remote runtime version or integrity mismatch; stop and reconcile before upgrading")
    if {p.name for p in runtime.iterdir()} != FILES:
        raise ValueError("Remote runtime manifest mismatch")


def process():
    if sys.platform != "linux":
        raise ValueError("SSH daemon currently requires Linux")
    channel = len(sys.argv) == 2 and sys.argv[1] == "--channel"
    raw = sys.stdin.buffer.readline(2 * 1024 * 1024) if channel else sys.stdin.buffer.read(2 * 1024 * 1024)
    if channel and not raw.endswith(b"\n"):
        raise ValueError("Invalid remote server greeting")
    q = json.loads(raw)
    method = q["method"]
    if channel != (method == "channel"):
        raise ValueError("Invalid transport operation")
    if method not in ("probe", "start", "status", "stop", "rpc", "channel"):
        raise ValueError("Unsupported remote daemon operation")
    manifest = q["manifest"]
    if set(manifest) != FILES or any(not isinstance(v, str) or not re.fullmatch("[a-f0-9]{64}", v) for v in manifest.values()):
        raise ValueError("Invalid runtime manifest")
    if method == "probe" and not (Path.home() / ".uwa" / "remote-runtime").exists():
        return {"installed": False}
    base = Path.home() / ".uwa"
    private_dir(base)
    runtime = base / "remote-runtime"
    if not runtime.exists() and not runtime.is_symlink():
        if method != "start":
            raise ValueError("SSH daemon is not installed; run service start first")
        files = q.get("files", {})
        if set(files) != FILES:
            raise ValueError("Missing runtime bundle; retry service start")
        # Only a complete, hash-verified bundle is published. Concurrent installers
        # race on rename, never overwrite a populated runtime.
        staging = Path(tempfile.mkdtemp(prefix=".remote-stage-", dir=base))
        try:
            for filename, source in files.items():
                data = source.encode("utf-8")
                if digest(data) != manifest[filename]:
                    raise ValueError("Runtime bundle integrity mismatch")
                fd = os.open(staging / filename, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
                with os.fdopen(fd, "wb") as f:
                    f.write(data)
            try:
                staging.rename(runtime)
            except OSError:
                if not runtime.exists():
                    raise
            installed = not staging.exists()
        finally:
            if staging.exists():
                shutil.rmtree(staging)
    else:
        installed = False
    check(runtime, manifest)
    if method == "probe":
        return {"installed": True}
    node = shutil.which("node")
    if not node:
        raise ValueError("Remote Node.js 22.13+ with node:sqlite is required; install it on the host")
    env = dict(os.environ)
    # Do not allow a user's shell startup to select another service DB or inject
    # a Bot credential into the remote owner session.
    for key in ("UWA_STATE_DIR", "UWA_BOT_TOKEN", "ELECTRON_RUN_AS_NODE", "NODE_OPTIONS", "UWA_EXPECTED_RUNTIME", "UWA_EXPECTED_NODE"):
        env.pop(key, None)
    fingerprint = digest(json.dumps(sorted(manifest.items()), separators=(",", ":")).encode())
    env["UWA_EXPECTED_RUNTIME"] = fingerprint

    if channel:
        expected = q.get("expectedNode")
        nonce = q.get("clientNonce")
        client_key = q.get("clientPublicKey")
        if not isinstance(expected, str) or not re.fullmatch(r"[\w-]{1,100}", expected) or not isinstance(nonce, str) or not re.fullmatch(r"[a-f0-9]{64}", nonce) or not isinstance(client_key, str) or not 1 <= len(client_key) <= 256 or "\0" in client_key:
            raise ValueError("Pinned remote server node and challenge required")
        env["UWA_EXPECTED_NODE"] = expected
        # The client sends only this public greeting before it validates the
        # signed proof. Replace this process with the installed channel
        # server on the same stdin/stdout SSH stream. No public socket.
        os.execve(node, [node, str(runtime / "remote-channel.cjs"), "--serve", nonce, client_key], env)

    def call(verb):
        result = subprocess.run([node, str(runtime / "cli.cjs"), "service", verb], env=env, capture_output=True, text=True, timeout=20)
        response = json.loads(result.stdout)
        if result.returncode:
            raise ValueError(response.get("error", "Remote daemon command failed"))
        return response

    if method == "rpc":
        argv = q.get("argv")
        allowed = {("bot", "create"), ("bot", "update"), ("bot", "list"), ("bot", "get"), ("bot", "whoami"),
                   ("bot", "start"), ("bot", "stop"), ("session", "primary"), ("session", "catalog"), ("session", "task-create"), ("session", "view"), ("session", "enqueue"), ("session", "withdraw"), ("session", "stop"), ("session", "resume"), ("task", "list"), ("task", "get"), ("task", "events"),
                   ("worker", "start"), ("worker", "get"), ("worker", "cancel"), ("worker", "inspect"),
                   ("node", "info"), ("workspace", "inspect"), ("workspace", "read"), ("workspace", "status"),
                   ("memory", "list"), ("memory", "search"), ("memory", "put"), ("memory", "get"), ("memory", "delete"),
                   ("peer", "authorize"), ("peer", "revoke"), ("peer", "deliver"), ("peer", "receipt"), ("server", "key")}
        if not isinstance(argv, list) or not all(isinstance(x, str) for x in argv) or tuple(argv[:2]) not in allowed:
            raise ValueError("Unsupported remote owner command")
        if any(x == "--ssh" or x.startswith("--ssh=") or x == "--port" or x.startswith("--port=") or x == "--_stdin" for x in argv[2:]):
            raise ValueError("Remote command cannot relay to a further SSH node")
        if tuple(argv[:2]) == ("bot", "start"):
            if "--background" not in argv or not any(x.startswith("--key=") and len(x)>6 for x in argv):
                raise ValueError("Remote start requires background and durable request key")
            if call("status").get("runtime") != fingerprint:
                raise ValueError("Running daemon version mismatch")
        def owner(args):
            result = subprocess.run([node, str(runtime / "cli.cjs"), "--_stdin"], input=json.dumps(args), env=env, capture_output=True, text=True, timeout=20)
            response = json.loads(result.stdout)
            if result.returncode:
                raise OwnerCommandError(response.get("error", "Remote owner command failed"), response.get("state") == "unknown")
            return response
        identity = owner(["bot", "whoami"])
        if q.get("expectedNode") and identity["nodeId"] != q["expectedNode"]:
            raise ValueError("Pinned SSH node identity mismatch; refusing remote operation")
        if (argv[0] == "memory" or argv[0] == "peer" or argv[0] == "server" or argv[:2] == ["bot","update"]) and not q.get("expectedNode"):
            raise ValueError("Remote memory/profile operations require pinned node identity")
        if argv[:2] in (["session","catalog"],["session","task-create"],["session","view"],["session","enqueue"],["session","withdraw"],["session","stop"],["session","resume"]):
            if not q.get("expectedNode") or not any(x.startswith("--binding-json=") for x in argv[2:]):
                raise ValueError("Remote desktop primary operation requires pinned node and Git binding")
        primary_operation = argv[:2] == ["session", "primary"] or (argv[:2] == ["bot", "start"] and "--primary" in argv)
        if primary_operation:
            if not q.get("expectedNode"):
                raise ValueError("Remote primary operation requires pinned node identity")
            if not any(x.startswith("--root=/") for x in argv[2:]):
                raise ValueError("Remote primary requires an absolute workspace root")
            if argv[:2] == ["bot", "start"] and not any(x.startswith("--primary-id=") and len(x)>13 for x in argv[2:]):
                raise ValueError("Remote primary start requires observed primary ID")
        if argv[:2] in (["worker", "start"], ["worker", "cancel"]):
            if not q.get("expectedNode"):
                raise ValueError("Remote worker mutation requires pinned node identity")
            if call("status").get("runtime") != fingerprint:
                raise ValueError("Running daemon version mismatch")
        # Recheck the expected node inside the actual service transaction as
        # well as the SSH envelope. A background submission carries this pin
        # into daemon admission, rather than only checking during observation.
        if q.get("expectedNode"):
            env["UWA_EXPECTED_NODE"] = q["expectedNode"]
        return {"nodeId": identity["nodeId"], "result": owner(argv)}

    # A running daemon may have been started from a different install. Do not
    # mistake matching files on disk for a matching running version.
    if method == "stop":
        if call("status").get("runtime") != fingerprint:
            raise ValueError("Running daemon version mismatch; use the original installation to stop")
        response = call("stop")
    else:
        response = call(method)
        if response.get("runtime") != fingerprint:
            raise ValueError("Running daemon version mismatch; use the original installation to stop")
    return {**response, "installed": installed, "runtime": fingerprint}


try:
    print(json.dumps({"value": process()}))
except Exception as error:
    print(json.dumps({"error": str(error), "uncertain": getattr(error, "uncertain", False) or isinstance(error, (subprocess.TimeoutExpired, json.JSONDecodeError))}))
