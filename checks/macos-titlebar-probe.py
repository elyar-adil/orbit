"""Optional Mac-hosted diagnostic, never a mandatory package gate.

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
import struct
import subprocess
import sys
import tempfile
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


def native_probe(archive, source, output, report):
    # CI-only fixture. Never launch this against a real user's existing
    # Uwa profile: Tauri/WebKit's app data location is OS controlled.
    if sys.platform != "darwin" or os.environ.get("GITHUB_ACTIONS") != "true" or os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted":
        raise ProbeUnavailable("requires a disposable GitHub-hosted macOS runner; not a developer's Mac")
    require(re.fullmatch(r"[0-9a-f]{40}", source), "exact candidate SHA required")
    report["source_sha"] = source
    report["archive_sha256"] = sha256(archive)
    report["host_macos"] = run("sw_vers", "-productVersion", capture_output=True, text=True).stdout.strip()
    with tempfile.TemporaryDirectory(prefix="uwa-native-titlebar-") as temp:
        work = Path(temp)
        run("ditto", "-x", "-k", archive, work, timeout=30)
        app = work / "Uwa.app"
        info = plistlib.loads((app / "Contents/Info.plist").read_bytes())
        require(info["CFBundleIdentifier"] == "studio.orbit.desktop", "unexpected app bundle")
        report["bundle_version"] = info["CFBundleShortVersionString"]
        executable = app / "Contents/MacOS" / info["CFBundleExecutable"]
        run("codesign", "--verify", "--deep", "--strict", app, timeout=30, capture_output=True)
        report["signature_verified"] = True
        helper = work / "window-probe"
        try:
            run("swiftc", Path(__file__).with_name("macos-titlebar-window.swift"), "-o", helper,
                timeout=45, capture_output=True)
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as err:
            detail = getattr(err, "stderr", b"") or b""
            if isinstance(detail, bytes):
                detail = detail.decode(errors="replace")
            raise ProbeUnavailable(f"native SDK helper unavailable: {err}; {detail[-3000:]}") from err
        # Only a fresh empty fixture. The GitHub-hosted runner is ephemeral,
        # including WebKit's system-selected storage; no real models/keys.
        home, state, tmp = work / "home", work / "state", work / "tmp"
        for path in (home, state, tmp):
            path.mkdir()
        # Do not pass GitHub or provider credentials to the launched fixture.
        env = {k: os.environ[k] for k in ("PATH", "LANG", "LC_ALL", "USER", "LOGNAME") if k in os.environ}
        env.update(HOME=str(home), UWA_STATE_DIR=str(state), TMPDIR=str(tmp),
                   XDG_CONFIG_HOME=str(home / "config"), XDG_DATA_HOME=str(home / "data"),
                   XDG_CACHE_HOME=str(home / "cache"), SHELL="/bin/zsh")
        log = output / "app.log"
        with log.open("wb") as stream:
            child = subprocess.Popen([str(executable)], env=env, cwd=work, stdout=stream, stderr=stream)
            try:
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
            finally:
                if child.poll() is None:
                    child.terminate()
                    try:
                        child.wait(timeout=7)
                    except subprocess.TimeoutExpired:
                        child.kill()
                        child.wait(timeout=5)
                # A detached daemon may have initialized while rendering the
                # welcome screen. Stop only the isolated fixture's daemon.
                sidecar = app / "Contents/Resources/sidecar"
                try:
                    run(sidecar / "node", sidecar / "cli.cjs", "service", "stop",
                        env=env, cwd=work, timeout=8, capture_output=True)
                except (subprocess.CalledProcessError, subprocess.TimeoutExpired, OSError) as err:
                    report["fixture_daemon_cleanup"] = str(err)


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
    # distinct code; optional continue-on-error never converts it into PASS.
    return {"passed": 0, "failed": 1, "unavailable": 2}[report["status"]]


if __name__ == "__main__":
    raise SystemExit(main())
