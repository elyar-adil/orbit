#!/usr/bin/env python3
"""Smoke-test the built site in real Chromium at phone/tablet/desktop widths."""
import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import shutil
import subprocess
import tempfile
from threading import Thread

# The fixture is served in memory and never uploaded to Pages. Each iframe uses
# a genuine viewport width, a same-origin page, and the production stylesheet.
HARNESS = b'''<!doctype html><html data-status="pending"><meta charset="utf-8">
<title>Uwa responsive smoke</title><pre id="result">pending</pre>
<script>
const result = document.querySelector('#result');
const records = [];
function check(condition, details) { if (!condition) throw Error(details); }
async function test(locale, width) {
  const frame = document.createElement('iframe');
  frame.style.cssText = `width:${width}px;height:900px;border:0;display:block`;
  const load = new Promise((resolve, reject) => { frame.onload = resolve; frame.onerror = reject; });
  frame.src = locale === 'en' ? '/' : '/zh/';
  document.body.appendChild(frame);
  await load;
  const win = frame.contentWindow, doc = frame.contentDocument;
  const label = `${locale} ${width}px`;
  check(win.innerWidth === width, `${label}: unexpected viewport ${win.innerWidth}`);
  check(doc.documentElement.lang === locale, `${label}: wrong language`);
  check(doc.documentElement.scrollWidth <= doc.documentElement.clientWidth,
        `${label}: horizontal overflow ${doc.documentElement.scrollWidth} > ${doc.documentElement.clientWidth}`);
  check(doc.querySelector('h1')?.getBoundingClientRect().height > 0, `${label}: missing heading`);
  check(win.getComputedStyle(doc.querySelector('.hero')).display === 'grid', `${label}: CSS missing`);
  check([...doc.images].every(img => img.complete && img.naturalWidth > 0), `${label}: image missing`);
  const downloads = [...doc.querySelectorAll('.download-button')];
  check(downloads.length === 3 && downloads.every(a => a.href.startsWith('https://github.com/elyar-adil/uwa/releases/download/')), `${label}: invalid preview links`);
  doc.querySelector('.hero-actions .primary').click();
  check(win.location.hash === '#download', `${label}: download CTA did not navigate`);
  const language = new Promise((resolve, reject) => { frame.onload = resolve; frame.onerror = reject; });
  doc.querySelector('.language').click();
  await language;
  check(frame.contentDocument.documentElement.lang === (locale === 'en' ? 'zh-CN' : 'en'), `${label}: language link failed`);
  records.push(`PASS ${label}: actual layout, loaded assets, download CTA and locale navigation`);
  result.textContent = records.join('\\n');
  frame.remove();
}
(async () => {
  try {
    for (const locale of ['en', 'zh-CN']) for (const width of [320, 390, 768, 1440]) await test(locale, width);
    document.documentElement.dataset.status = 'passed';
  } catch (error) {
    document.documentElement.dataset.status = 'failed';
    result.textContent += '\\nFAIL ' + error.message;
  }
})();
</script></html>'''


class Handler(SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path == '/__uwa_responsive_test__':
            self.send_response(200)
            self.send_header('Content-Type', 'text/html; charset=utf-8')
            self.send_header('Content-Length', str(len(HARNESS)))
            self.end_headers()
            self.wfile.write(HARNESS)
        else:
            super().do_GET()

    def log_message(self, fmt, *args):
        pass


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--site', type=Path, required=True)
    parser.add_argument('--browser', default=shutil.which('google-chrome') or shutil.which('chromium'))
    args = parser.parse_args()
    if not args.browser or not (args.site / 'index.html').is_file():
        parser.error('Chromium executable and built site are required')
    server = ThreadingHTTPServer(('127.0.0.1', 0), partial(Handler, directory=str(args.site.resolve())))
    Thread(target=server.serve_forever, daemon=True).start()
    try:
        with tempfile.TemporaryDirectory(prefix='uwa-pages-chrome-') as profile:
            proc = subprocess.run([
                args.browser, '--headless', '--disable-gpu', '--disable-dev-shm-usage',
                '--no-sandbox', '--no-first-run', '--disable-background-networking',
                f'--user-data-dir={profile}', '--window-size=1600,1000', '--dump-dom',
                '--virtual-time-budget=15000',
                f'http://127.0.0.1:{server.server_port}/__uwa_responsive_test__',
            ], text=True, capture_output=True, timeout=60, check=False)
        if proc.returncode or 'data-status="passed"' not in proc.stdout:
            raise SystemExit(f'Responsive test failed:\n{proc.stdout}\n{proc.stderr[-4000:]}')
        result = proc.stdout.split('<pre id="result">', 1)[1].split('</pre>', 1)[0]
        print(result)
    finally:
        server.shutdown()
        server.server_close()


if __name__ == '__main__':
    main()
