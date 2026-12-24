"""Mac-hosted native package acceptance and artifact diagnostic.

Measures native WindowServer pixels from the extracted preview ZIP. Does not
request permissions, modify native UI, or run on a developer's local Mac.
"""
from collections import Counter
import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import plistlib
import re
import signal
import sqlite3
import stat
import struct
import subprocess
import sys
import tempfile
import unicodedata
import time
import zlib


class ProbeFailure(RuntimeError):
    pass


class ProbeUnavailable(RuntimeError):
    pass


def require(condition, message):
    if not condition:
        raise ProbeFailure(message)


def sha256(path):
    with Path(path).open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def read_png_top(path, max_y):
    """Decode only the top rows of an RGB/RGBA non-interlaced WindowServer PNG."""
    data = Path(path).read_bytes()
    require(data[:8] == b"\x89PNG\r\n\x1a\n", "capture is not PNG")
    pos, compressed = 8, bytearray()
    width = height = channels = 0
    while pos + 12 <= len(data):
        n, kind = struct.unpack_from(">I4s", data, pos)
        chunk = data[pos + 8:pos + 8 + n]
        require(len(chunk) == n, "truncated PNG chunk")
        if kind == b"IHDR":
            width, height, bits, color, comp, filtering, interlace = struct.unpack(">IIBBBBB", chunk)
            require(bits == 8 and color in (2, 6) and (comp, filtering, interlace) == (0, 0, 0),
                    "unsupported capture PNG pixel format")
            channels = 3 if color == 2 else 4
        elif kind == b"IDAT":
            compressed.extend(chunk)
        elif kind == b"IEND":
            break
        pos += n + 12
    require(300 <= width <= 8192 and 200 <= height <= 8192 and channels, "invalid capture size")
    raw = zlib.decompress(compressed)
    stride = width * channels
    require(len(raw) == (stride + 1) * height, "truncated PNG image")
    previous, rows = bytearray(stride), []
    for y in range(min(height, max_y)):
        start = y * (stride + 1)
        method = raw[start]
        require(0 <= method <= 4, "invalid PNG row filter")
        row = bytearray(raw[start + 1:start + 1 + stride])
        if method:
            for i in range(stride):
                a = row[i - channels] if i >= channels else 0
                b = previous[i]
                c = previous[i - channels] if i >= channels else 0
                if method == 1:
                    v = a
                elif method == 2:
                    v = b
                elif method == 3:
                    v = (a + b) // 2
                else:
                    p = a + b - c
                    da, db, dc = abs(p - a), abs(p - b), abs(p - c)
                    v = a if da <= db and da <= dc else b if db <= dc else c
                row[i] = (row[i] + v) & 255
        rows.append(row)
        previous = row
    return width, height, channels, rows


def luminance(rgb):
    return (54 * rgb[0] + 183 * rgb[1] + 19 * rgb[2]) / 256


def region(rows, channels, scale, bounds):
    x0, y0, x1, y1 = bounds
    for y in range(round(y0 * scale), min(round(y1 * scale), len(rows))):
        row = rows[y]
        for x in range(round(x0 * scale), min(round(x1 * scale), len(row) // channels)):
            rgb = tuple(row[x * channels:x * channels + 3])
            if channels == 4 and row[x * channels + 3] < 224:
                continue
            yield x, y, rgb


def geometry(points, scale):
    require(points, "measured region contains no visible pixels")
    xs, ys = zip(*points)
    return {
        "center": [round((min(xs) + max(xs) + 1) / (2 * scale), 2),
                   round((min(ys) + max(ys) + 1) / (2 * scale), 2)],
        "size": [round((max(xs) - min(xs) + 1) / scale, 2),
                 round((max(ys) - min(ys) + 1) / scale, 2)],
        "area": round(len(points) / scale**2, 1),
    }


def contrast_points(rows, channels, scale, bounds):
    samples = list(region(rows, channels, scale, bounds))
    require(samples, "no opaque UI pixels")
    # Quantized dominant luma catches both the dark and the light app theme.
    background = Counter(round(luminance(rgb) / 8) * 8 for _, _, rgb in samples).most_common(1)[0][0]
    return [(x, y) for x, y, rgb in samples if abs(luminance(rgb) - background) >= 38]


def measure(path, window):
    # First parse dimensions; load enough rows for logical titlebar + sidebar
    # heading at up to Retina 3×. No synthetic CSS geometry substitutes pixels.
    width, height, channels, rows = read_png_top(path, 330)
    scale = width / window["width"]
    require(0.95 <= scale <= 3.05 and abs(height / window["height"] - scale) < 0.04,
            "window-only PNG does not match WindowServer bounds; shadow/scale ambiguous")
    colors = {
        "close": lambda r, g, b: r >= 180 and r - g >= 75 and r - b >= 60 and abs(g - b) <= 65,
        "minimize": lambda r, g, b: r >= 180 and g >= 115 and -35 <= r - g <= 100 and min(r, g) - b >= 48,
        "zoom": lambda r, g, b: g >= 125 and g - r >= 45 and g - b >= 30,
    }
    # Native buttons can be inactive/gray. That is not successful evidence.
    native = list(region(rows, channels, scale, (5, 3, 89, 50)))
    lights = {}
    for name, predicate in colors.items():
        points = [(x, y) for x, y, rgb in native if predicate(*rgb)]
        lights[name] = geometry(points, scale)
        w, h = lights[name]["size"]
        require(7 <= w <= 24 and 7 <= h <= 24 and 0.6 <= w / h <= 1.67 and lights[name]["area"] >= 25,
                f"ambiguous or absent native {name} light: {lights[name]}")
    xs = [lights[name]["center"][0] for name in ("close", "minimize", "zoom")]
    require(xs[0] < xs[1] < xs[2] < 89 and min(xs[1] - xs[0], xs[2] - xs[1]) > 10,
            f"native controls not separated/ordered: {xs}")
    toggle = geometry(contrast_points(rows, channels, scale, (97, 13, 119, 39)), scale)
    logo = geometry(contrast_points(rows, channels, scale, (130, 12, 153, 40)), scale)
    name = geometry(contrast_points(rows, channels, scale, (154, 12, 194, 40)), scale)
    for label, item in (("sidebar toggle", toggle), ("swallow", logo), ("Uwa wordmark", name)):
        require(item["area"] >= 10 and item["size"][0] >= 7 and item["size"][1] >= 7,
                f"{label} glyph absent or ambiguous: {item}")
    # Sidebar heading is actual "Bots" ink. In the isolated collapsed welcome
    # screen this rectangle is empty. It establishes an observed state change.
    sidebar_ink = len(contrast_points(rows, channels, scale, (12, 60, 90, 96))) / scale**2
    return {"png_size": [width, height], "scale": scale, "lights": lights,
            "toggle": toggle, "swallow": logo, "wordmark": name,
            "sidebar_heading_ink": round(sidebar_ink, 1)}


def visible_health(ax, ocr):
    """Accept actual text from AX or on-device OCR, not expected mock labels."""
    def normalized(text):
        return "".join(c for c in unicodedata.normalize("NFKC", str(text)).casefold() if c.isalnum())
    def flags(texts):
        items = [normalized(x) for x in texts if x]
        combined = "".join(items)
        welcome = (any(x in combined for x in ("从哪里开始", "wheretostart", "wheredoistart", "wheretobegin"))
                   or ("打开本地文件夹" in combined and "ssh远程连接" in combined)
                   or ("openlocalfolder" in combined and ("sshremoteconnection" in combined or "connectoverssh" in combined)))
        bots = (any(re.fullmatch(r"bots[0-9o]*", item) for item in items)
                or any(x in combined for x in ("还没有bots", "bots工作台", "nobots", "createyourfirstbot")))
        errors = [label for label in ("serviceapi暂不可用", "桌面后台已断开", "serviceapiunavailable", "desktopbackenddisconnected")
                  if label in combined]
        return {"welcome": welcome, "bots": bots, "errors": errors}
    ax_flags = flags(text for record in ax.get("records", []) for text in record.get("texts", []))
    ocr_flags = flags(line["text"] for line in ocr.get("lines", []) if line.get("confidence", 0) >= 0.35)
    evidence = [kind for kind, f in (("AX", ax_flags), ("VisionOCR", ocr_flags)) if f["welcome"] and f["bots"]]
    errors = sorted(set(ax_flags["errors"] + ocr_flags["errors"]))
    return {"passed": bool(evidence) and not errors, "sources": evidence, "errors": errors,
            "ax": ax_flags, "ocr": ocr_flags}


def assert_aligned(data):
    centers = {name: item["center"] for name, item in data["lights"].items()}
    centers.update({name: data[name]["center"] for name in ("toggle", "swallow", "wordmark")})
    ys = [point[1] for point in centers.values()]
    require(max(ys) - min(ys) <= 3.5 and all(abs(y - 26) <= 3.5 for y in ys),
            f"rendered chrome/native traffic-light vertical alignment failed: {centers}")
    require(98 <= centers["toggle"][0] <= 118 and 132 <= centers["swallow"][0] <= 151,
            f"toggle/logo not in the native safe strip: {centers}")
    return centers


def assert_fixed(expanded, collapsed, restored):
    first = assert_aligned(expanded)
    for sample in (collapsed, restored):
        other = assert_aligned(sample)
        for name in first:
            require(math.dist(first[name], other[name]) <= 2.0,
                    f"{name} moved on sidebar toggle: {first[name]} -> {other[name]}")
    before, after, again = (x["sidebar_heading_ink"] for x in (expanded, collapsed, restored))
    require(before >= 18 and after <= max(6, before * 0.18) and again >= before * 0.70,
            f"native click did not visibly collapse and restore the sidebar: {before}, {after}, {again}")


def run(*args, timeout=20, **kwargs):
    return subprocess.run(list(map(str, args)), check=True, timeout=timeout, **kwargs)


def require_canonical(path):
    """Do not disable Tauri's native current_exe symlink security policy."""
    path = Path(path)
    require(path.is_absolute() and path.exists() and path.resolve() == path,
            f"noncanonical fixture path: {path}")
    require(not any(p.is_symlink() for p in (path, *path.parents)),
            f"symlink ancestor in executable/resource path: {path}")
    return path


def focused_crash_reports(runner_home, executable, started, pid, output, report):
    # This is a disposable account, but still retain only reports generated
    # by this exact app launch. Never collect generic machine diagnostics.
    candidates = []
    path = runner_home / "Library/Logs/DiagnosticReports"
    if path.is_dir():
        for entry in path.iterdir():
            if entry.suffix not in {".ips", ".crash"} or not entry.name.lower().startswith("uwa"):
                continue
            try:
                if entry.stat().st_mtime < started - 2 or entry.stat().st_size > 2_000_000:
                    continue
                content = entry.read_text(errors="replace")
                if str(executable) not in content:
                    continue
                candidates.append((entry.name, content))
            except OSError:
                continue
    for name, content in candidates[:3]:
        (output / name).write_text(content)
    report["focused_crash_reports"] = [name for name, _ in candidates[:3]]
    if pid:
        try:
            log = run("/usr/bin/log", "show", "--last", "2m", "--style", "compact",
                      "--predicate", f'processIdentifier == {int(pid)} AND process == "uwa"',
                      capture_output=True, text=True, timeout=12)
            (output / "focused-unified.log").write_text(log.stdout[-16000:])
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired, OSError) as err:
            report["focused_unified_log"] = str(err)


class LaunchServicesSession:
    """Launch the identical signed bundle through macOS's regular app path."""
    def __init__(self, app, executable, helper, env, state, output, report):
        self.app, self.helper, self.env = app, helper, env
        self.executable = executable
        self.pid = None
        stdout, stderr = output / "app.stdout.log", output / "app.stderr.log"
        stdout.touch()
        stderr.touch()
        report["launch_method"] = "LaunchServices /usr/bin/open -W -n -a"
        # --stdout/--stderr and --env are documented by the native open(1)
        # utility shipped with macOS 26; no private shell or injected code.
        with (output / "open.log").open("wb") as log:
            self.launcher = subprocess.Popen(
                ["/usr/bin/open", "-W", "-n", "-a", str(app),
                 "--stdout", str(stdout), "--stderr", str(stderr),
                 "--env", f"UWA_STATE_DIR={state}", "--env", "RUST_BACKTRACE=1"],
                cwd=app.parent, env=env, stdout=log, stderr=log)
        deadline = time.monotonic() + 20
        try:
            while time.monotonic() < deadline:
                if self.launcher.poll() is not None:
                    raise ProbeFailure(f"normal LaunchServices launch exited before live app registration: {self.launcher.returncode}")
                result = self.find()
                if result.get("status") == "available":
                    self.pid = int(result["pid"])
                    report["launched_pid"] = self.pid
                    return
                time.sleep(0.35)
            raise ProbeFailure("normal LaunchServices launch did not register exact extracted bundle")
        except Exception:
            # No persistent helper process if registration timed out. A
            # late-registered app must match our exact extracted bundle URL.
            try:
                result = self.find()
                if result.get("status") == "available":
                    self.pid = int(result["pid"])
                    report["launched_pid"] = self.pid
            except Exception:
                pass
            self.close()
            raise

    def find(self):
        result = run(self.helper, "find", self.app, capture_output=True, text=True, timeout=8)
        return json.loads(result.stdout)

    def poll(self):
        status = self.launcher.poll()
        if status is not None:
            return status
        if self.pid is None:
            return 1
        try:
            os.kill(self.pid, 0)
        except ProcessLookupError:
            return 1
        return None

    @property
    def returncode(self):
        return self.poll()

    def verify_sidecar(self):
        # The Rust setup hook resolves the signed resource directory and
        # spawns this exact Node child. Native app + child liveness proves the
        # resource lookup completed; a successful open command alone does not.
        deadline = time.monotonic() + 15
        node = str(self.app / "Contents/Resources/sidecar/node")
        sidecar = str(self.app / "Contents/Resources/sidecar/sidecar.cjs")
        while time.monotonic() < deadline:
            require(self.poll() is None, f"normal extracted app exited: {self.returncode}")
            processes = run("/bin/ps", "-axww", "-o", "ppid=,pid=,command=", capture_output=True, text=True).stdout
            for line in processes.splitlines():
                fields = line.strip().split(None, 2)
                if len(fields) == 3 and fields[0] == str(self.pid) and node in fields[2] and sidecar in fields[2]:
                    return {"app_pid": self.pid, "bundled_node_pid": int(fields[1]), "resource_path": str(Path(node).parent)}
            time.sleep(0.4)
        raise ProbeFailure("normal extracted app did not retain its exact bundled sidecar child")

    def close(self):
        # Re-identify the app by canonical bundle URL before signalling. Never
        # signal another process merely because a PID has been reused.
        try:
            match = self.find()
            if match.get("status") == "available" and int(match["pid"]) == self.pid:
                os.kill(self.pid, signal.SIGTERM)
        except (ProcessLookupError, subprocess.SubprocessError, OSError):
            pass
        try:
            self.launcher.wait(timeout=7)
        except subprocess.TimeoutExpired:
            self.launcher.terminate()
            try:
                self.launcher.wait(timeout=4)
            except subprocess.TimeoutExpired:
                self.launcher.kill()
                self.launcher.wait(timeout=4)


def native_probe(archive, source, output, report):
    # CI-only fixture. Never launch this against a real user's existing
    # Uwa profile: Tauri/WebKit's app data location is OS controlled.
    if sys.platform != "darwin" or os.environ.get("GITHUB_ACTIONS") != "true" or os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted":
        raise ProbeUnavailable("requires a disposable GitHub-hosted macOS runner; not a developer's Mac")
    require(re.fullmatch(r"[0-9a-f]{40}", source), "exact candidate SHA required")
    report["source_sha"] = source
    report["archive_sha256"] = sha256(archive)
    report["host_macos"] = run("sw_vers", "-productVersion", capture_output=True, text=True).stdout.strip()
    # The first native attempt used /var/folders/..., whose /var ancestor
    # is a symlink. Tauri Utils StartingBinary rejects any macOS symlink
    # ancestor before main(), mapping failure to UnknownPath. Normal Finder/
    # LaunchServices app launch must use the real canonical bundle location.
    runner_home = require_canonical(Path(os.environ["HOME"]).resolve())
    runner_temp = require_canonical(Path(os.environ["RUNNER_TEMP"]).resolve())
    applications = Path("/Applications")
    report["canonical_runner_temp"] = str(runner_temp)
    report["applications_directory"] = {"path": str(applications), "resolved": str(applications.resolve()), "symlink": applications.is_symlink()}
    with tempfile.TemporaryDirectory(prefix="uwa-native-titlebar-", dir=runner_temp) as temp:
        work = require_canonical(Path(temp).resolve())
        run("ditto", "-x", "-k", archive, work, timeout=30)
        app = work / "Uwa.app"
        info = plistlib.loads((app / "Contents/Info.plist").read_bytes())
        require(info["CFBundleIdentifier"] == "studio.orbit.desktop", "unexpected app bundle")
        report["bundle_version"] = info["CFBundleShortVersionString"]
        executable = require_canonical(app / "Contents/MacOS" / info["CFBundleExecutable"])
        resources = require_canonical(executable.parent.parent / "Resources")
        require(all((resources / name).is_file() for name in ("sidecar/node", "sidecar/sidecar.cjs", "sidecar/cli.cjs",
            "sidecar/node_modules/node-pty/prebuilds/darwin-arm64/pty.node",
            "sidecar/node_modules/node-pty/prebuilds/darwin-arm64/spawn-helper")), "signed bundle is missing sidecar resources")
        report["canonical_executable"] = str(executable)
        report["verified_resource_directory"] = str(resources)
        run("codesign", "--verify", "--deep", "--strict", app, timeout=30, capture_output=True)
        report["signature_verified"] = True
        helper = work / "window-probe"
        try:
            run("swiftc", Path(__file__).resolve().with_name("macos-titlebar-window.swift"), "-o", helper,
                timeout=45, capture_output=True)
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as err:
            detail = getattr(err, "stderr", b"") or b""
            if isinstance(detail, bytes):
                detail = detail.decode(errors="replace")
            raise ProbeUnavailable(f"native SDK helper unavailable: {err}; {detail[-3000:]}") from err
        # The hosted Mac has a fresh native account; keep its real HOME so
        # LaunchServices/AppKit/WebKit normal paths are not fabricated. Isolate
        # Uwa daemon state in a temp dir and never forward credential variables.
        state = work / "state"
        state.mkdir(mode=0o700)
        require(stat.S_IMODE(state.stat().st_mode) == 0o700, "fixture state directory must be mode 0700")
        env = {k: os.environ[k] for k in ("PATH", "LANG", "LC_ALL", "USER", "LOGNAME", "TMPDIR", "SHELL") if k in os.environ}
        env.update(HOME=str(runner_home), UWA_STATE_DIR=str(state), RUST_BACKTRACE="1")
        started = time.time()
        child = None
        try:
            child = LaunchServicesSession(app, executable, helper, env, state, output, report)
            first_sidecar = child.verify_sidecar()
            time.sleep(5)
            live_sidecar = child.verify_sidecar()
            require(first_sidecar == live_sidecar, "bundled backend process changed immediately after launch")
            report["native_launch_sidecar"] = live_sidecar
            report["native_launch"] = "passed"
            def helper_call(*args):
                require(child.poll() is None, f"extracted Uwa exited: {child.returncode}")
                result = run(helper, *args, capture_output=True, text=True, timeout=15)
                return json.loads(result.stdout)
            def inspect():
                return helper_call("inspect", child.pid)
            def get_window():
                deadline = time.monotonic() + 18
                latest = {}
                while time.monotonic() < deadline:
                    latest = inspect()
                    if latest.get("status") == "available":
                        return latest
                    if "Screen Recording permission" in latest.get("reason", ""):
                        break
                    time.sleep(0.6)
                raise ProbeUnavailable(latest.get("reason", "no visible fixture window"))
            discovery = get_window()
            window = discovery["window"]
            report["window_server"] = discovery
            window_id = window["id"]
            def screenshot(label, expected_sidebar):
                path = output / (label + ".png")
                deadline = time.monotonic() + 15
                latest = None
                last_error = None
                got_capture = False
                while time.monotonic() < deadline:
                    require(child.poll() is None, "extracted Uwa exited while capturing")
                    path.unlink(missing_ok=True)
                    try:
                        run("screencapture", "-x", "-o", "-l", window_id, "-t", "png", path,
                            timeout=10, capture_output=True)
                    except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as e:
                        last_error = str(e)
                        time.sleep(0.6)
                        continue
                    if path.is_file():
                        got_capture = True
                        try:
                            latest = measure(path, window)
                            report.setdefault("measurements", {})[label] = latest
                            ink = latest["sidebar_heading_ink"]
                            if (expected_sidebar and ink >= 18) or (not expected_sidebar and ink <= 6):
                                report.setdefault("screenshots", {})[label] = {
                                    "file": path.name, "sha256": sha256(path)}
                                return latest
                            last_error = f"unexpected sidebar heading ink {ink}"
                        except ProbeFailure as e:
                            last_error = str(e)
                    time.sleep(0.6)
                if not got_capture:
                    raise ProbeUnavailable(f"WindowServer window-only capture unavailable: {last_error}")
                raise ProbeFailure(f"actual {label} capture did not show expected UI: {last_error}")
            expanded = screenshot("expanded", True)
            # The real WindowServer image is retained before any AX/health
            # assertion. WebKit may expose a partial/attributed AX tree; Vision
            # reads the exact captured pixels independently, no waiver.
            try:
                health = helper_call("health", child.pid, window_id)
            except (subprocess.SubprocessError, ValueError, OSError) as error:
                health = {"status": "unavailable", "reason": str(error)}
            (output / "native-ax-tree.json").write_text(json.dumps(health, ensure_ascii=False, indent=2) + "\n")
            report["native_accessibility_health"] = {k:v for k,v in health.items() if k != "records"}
            try:
                ocr = helper_call("ocr", output.resolve() / "expanded.png")
            except (subprocess.SubprocessError, ValueError, OSError) as error:
                ocr = {"status": "unavailable", "reason": str(error)}
            (output / "native-window-ocr.json").write_text(json.dumps(ocr, ensure_ascii=False, indent=2) + "\n")
            report["native_visible_health"] = visible_health(health, ocr)
            # Do not create this DB via CLI before verifying the actual
            # welcome UI's bot.import IPC. The fixture's fresh state directory
            # was empty and private; only the launched GUI could create it.
            db = state / "state.sqlite"
            deadline = time.monotonic() + 12
            while not db.is_file() and time.monotonic() < deadline:
                require(child.poll() is None, "app exited before initial service import")
                time.sleep(0.3)
            require(db.is_file() and not db.is_symlink(), "actual GUI boot did not initialize private service DB")
            require(stat.S_IMODE(db.stat().st_mode) == 0o600 and db.stat().st_uid == os.getuid(),
                    "GUI-created service database must be mode 0600 and owned by fixture account")
            with sqlite3.connect(db.as_uri() + "?mode=ro", uri=True, timeout=5) as connection:
                tables = {row[0] for row in connection.execute("SELECT name FROM sqlite_master WHERE type='table'")}
                require({"profiles", "service_meta", "primary_sessions"} <= tables, "GUI-created DB lacks expected service schema")
                require(connection.execute("SELECT COUNT(*) FROM profiles").fetchone()[0] == 0,
                        "isolated GUI fixture unexpectedly contains profiles")
            report["initial_gui_service_import"] = {"status": "passed", "state_mode": "0700", "db_mode": "0600",
                "schema": sorted({"profiles", "service_meta", "primary_sessions"}), "profiles": 0}
            # Now and only now prove the identical packaged Node can read
            # this GUI-created state through its real CLI service route.
            cli = subprocess.run([str(resources / "sidecar/node"), str(resources / "sidecar/cli.cjs"), "bot", "list"],
                                 env=env, cwd=work, timeout=12, capture_output=True, text=True)
            (output / "bundled-bot-list.log").write_text(cli.stdout + "\n" + cli.stderr)
            require(cli.returncode == 0, f"same GUI state service read failed: {cli.stderr[-1500:]}")
            require(json.loads(cli.stdout) == [], "same GUI state has unexpected Bot list")
            report["same_gui_state_service_read"] = "passed"
            # Separate sidecar fixture checks the actual signed bundle's
            # request protocol, SQLite, Node native PTY round trip (not an
            # unbundled build-stage substitute), in its own isolated state.
            smoke = subprocess.run([str(resources / "sidecar/node"), str(Path(__file__).resolve().with_name("sidecar-smoke.cjs")),
                                    str(resources / "sidecar")], env=env, cwd=work, timeout=30,
                                   capture_output=True, text=True)
            (output / "bundled-sidecar-smoke.log").write_text(smoke.stdout + "\n" + smoke.stderr)
            require(smoke.returncode == 0 and "Uwa backend and terminal passed" in smoke.stdout,
                    f"packaged sidecar smoke failed: {smoke.stderr[-1500:]}")
            report["packaged_sidecar_ipc_pty"] = "passed"
            assert_aligned(expanded)
            report["alignment_expanded"] = "passed"
            # Capture UI state before/after actual AXPress or a targeted
            # Quartz event. A posted input is NOT evidence of a toggle.
            for label, expected, prior in (("collapsed", False, "收起侧栏"), ("restored", True, "展开侧栏")):
                x, y = expanded["toggle"]["center"]
                action = helper_call("toggle", child.pid, window_id, x, y, prior)
                report.setdefault("native_inputs", {})[label] = action
                if action["status"] == "unavailable":
                    raise ProbeUnavailable(action["reason"])
                require(action["status"] == "posted", f"native toggle input failed: {action}")
                screenshot(label, expected)
            m = report["measurements"]
            assert_fixed(m["expanded"], m["collapsed"], m["restored"])
            report["native_sidebar_toggle"] = "passed"
            # Do not hide geometry behind an AX-only false negative. But
            # both observed visible UI health and native geometry are required
            # for the final PASS, with no permission or recognition waiver.
            require(report["native_visible_health"]["passed"],
                    f"actual native welcome/Service API unready: {report['native_visible_health']}")
            report["initial_gui_service_import"]["welcome_visible"] = True
        finally:
            exited_early = child is None or child.poll() is not None
            if child:
                child.close()
            if report.get("native_launch") != "passed" or exited_early:
                # Give the OS a short bounded interval to write a matching
                # crash report. Preserve stdout/stderr regardless of outcome.
                time.sleep(3)
                focused_crash_reports(runner_home, executable, started, child.pid if child else report.get("launched_pid"), output, report)
            sidecar = app / "Contents/Resources/sidecar"
            if not (state / "daemon.json").exists():
                report["fixture_daemon_cleanup"] = "not-started"
            else:
                try:
                    run(sidecar / "node", sidecar / "cli.cjs", "service", "stop",
                        env=env, cwd=work, timeout=8, capture_output=True)
                    report["fixture_daemon_cleanup"] = "stopped"
                except (subprocess.CalledProcessError, subprocess.TimeoutExpired, OSError) as err:
                    detail = getattr(err, "stderr", b"") or b""
                    if isinstance(detail, bytes):
                        detail = detail.decode(errors="replace")
                    report["fixture_daemon_cleanup"] = f"{err}; {detail[-2000:]}"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--source", required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=False)
    report = {"status": "failed", "native_sidebar_toggle": "not run"}
    try:
        native_probe(args.archive.resolve(), args.source, args.output, report)
        report["status"] = "passed"
    except ProbeUnavailable as error:
        report.update(status="unavailable", reason=str(error))
    except Exception as error:
        report.update(status="failed", reason=f"{type(error).__name__}: {error}")
    (args.output / "result.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report, indent=2))
    # Only actual measured success exits zero. Unavailable has its own
    # distinct code. The canonical desktop build treats both nonzero exits as failure.
    return {"passed": 0, "failed": 1, "unavailable": 2}[report["status"]]


if __name__ == "__main__":
    raise SystemExit(main())
