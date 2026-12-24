"""Synthetic pixel-verifier tests only; these do not claim native execution."""
import math
from pathlib import Path
import runpy
import struct
import tempfile
import unittest
import zlib

probe = runpy.run_path(str(Path(__file__).with_name("macos-titlebar-probe.py")))


def fixture(path, *, scale=1, dark=False, native_y=26, toggle_x=108,
            sidebar=True, native=True, shifted_name=False):
    # Deliberately artificial raster: only exercises the verifier, not a UI
    # screenshot or substitute for the real WindowServer artifact.
    width, height = 360 * scale, 220 * scale
    bg = (23, 26, 32) if dark else (255, 255, 255)
    ink = (232, 237, 245) if dark else (32, 42, 56)
    content = bytearray(bytes(bg) * width * height)

    def pixel(x, y, color):
        i = (y * width + x) * 3
        content[i:i+3] = bytes(color)

    def rect(x0, y0, x1, y1, color):
        for y in range(y0 * scale, y1 * scale):
            for x in range(x0 * scale, x1 * scale):
                pixel(x, y, color)

    if native:
        for cx, color in ((23, (255, 95, 87)), (46, (254, 188, 46)), (69, (40, 200, 64))):
            for y in range((native_y - 7) * scale, (native_y + 7) * scale):
                for x in range((cx - 7) * scale, (cx + 7) * scale):
                    if math.dist(((x+.5)/scale, (y+.5)/scale), (cx, native_y)) <= 6.8:
                        pixel(x, y, color)
    # Simulate only high-contrast glyph bounding boxes and thin strokes.
    rect(toggle_x-7, 19, toggle_x+7, 21, ink)
    rect(toggle_x-7, 31, toggle_x+7, 33, ink)
    rect(toggle_x-7, 21, toggle_x-5, 31, ink)
    rect(toggle_x+5, 21, toggle_x+7, 31, ink)
    rect(toggle_x-2, 21, toggle_x, 31, ink)
    rect(136, 17, 139, 35, ink)
    rect(133, 24, 150, 28, ink)
    dy = 7 if shifted_name else 0
    for x in (155, 164, 174, 183):
        rect(x, 20+dy, x+4, 32+dy, ink)
    if sidebar:
        for x in (16, 26, 36, 46, 60):
            rect(x, 71, x+4, 82, ink)

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind+data))
    rows = b"".join(b"\x00" + content[y*width*3:(y+1)*width*3] for y in range(height))
    path.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
                     + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b""))


class ProbeTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.path = Path(self.temp.name) / "synthetic.png"

    def tearDown(self):
        self.temp.cleanup()

    def measure(self, **args):
        fixture(self.path, **args)
        return probe["measure"](self.path, {"width": 360, "height": 220})

    def test_retina_and_both_themes(self):
        for scale in (1, 2, 3):
            for dark in (False, True):
                with self.subTest(scale=scale, dark=dark):
                    expanded = self.measure(scale=scale, dark=dark)
                    collapsed = self.measure(scale=scale, dark=dark, sidebar=False)
                    probe["assert_fixed"](expanded, collapsed, expanded)
                    self.assertEqual(expanded["lights"]["close"]["center"], [23.0, 26.0])

    def test_old_misaligned_native_lights_fail(self):
        with self.assertRaises(probe["ProbeFailure"]):
            probe["assert_aligned"](self.measure(native_y=17))

    def test_inactive_or_missing_lights_fail(self):
        with self.assertRaises(probe["ProbeFailure"]):
            self.measure(native=False)

    def test_toggle_jump_fails(self):
        with self.assertRaises(probe["ProbeFailure"]):
            probe["assert_fixed"](self.measure(), self.measure(toggle_x=112, sidebar=False), self.measure())

    def test_failed_visual_collapse_cannot_pass(self):
        with self.assertRaises(probe["ProbeFailure"]):
            probe["assert_fixed"](self.measure(), self.measure(), self.measure())

    def test_wordmark_baseline_failure(self):
        with self.assertRaises(probe["ProbeFailure"]):
            probe["assert_aligned"](self.measure(shifted_name=True))

    def test_actual_visible_health_sources_and_fail_closed(self):
        ax_partial = {"status": "available", "records": [{"role": "AXWebArea", "texts": [""]}]}
        ocr = {"status": "available", "lines": [{"text":"从哪里开始？", "confidence":0.99},
                {"text":"Bots 0", "confidence":0.93}]}
        self.assertTrue(probe["visible_health"](ax_partial, ocr)["passed"])
        self.assertEqual(probe["visible_health"](ax_partial, ocr)["sources"], ["VisionOCR"])
        ax = {"records":[{"texts":["从哪里开始？"]},{"texts":["还没有 Bots"]}]}
        self.assertTrue(probe["visible_health"](ax, {})["passed"])
        self.assertFalse(probe["visible_health"](ax_partial, {})["passed"])
        error = {"records":[{"texts":["Service API 暂不可用：undefined"]}]}
        self.assertFalse(probe["visible_health"](error, ocr)["passed"])
        self.assertFalse(probe["visible_health"](ax, {"lines":[{"text":"桌面后台已断开", "confidence":0.99}]})["passed"])
        self.assertFalse(probe["visible_health"]({}, {"lines":[{"text":"Where to start", "confidence":0.9}]})["passed"])

    def test_unsupported_host_not_pass(self):
        report = {}
        if probe["sys"].platform != "darwin":
            with self.assertRaises(probe["ProbeUnavailable"]):
                probe["native_probe"](self.path, "a"*40, self.path.parent, report)


if __name__ == "__main__":
    unittest.main()
