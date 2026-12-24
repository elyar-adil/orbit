#!/usr/bin/env python3
"""Smoke-test the built site in real Chromium at phone/tablet/desktop widths."""
import argparse
import json
import os
import signal
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import shutil
import subprocess
import tempfile
from threading import Event, Thread

# The fixture is served in memory and never uploaded to Pages. Each iframe uses
# a genuine viewport width, a same-origin page, and the production stylesheet.
HARNESS = b'''<!doctype html><html data-status="pending"><meta charset="utf-8">
<title>Uwa responsive smoke</title><pre id="result">pending</pre>
<script>
const result = document.querySelector('#result');
const records = [];
function check(condition, details) { if (!condition) throw Error(details); }
function loadFrame(frame, url) {
  return new Promise((resolve, reject) => {
    frame.onload = resolve;
    frame.onerror = reject;
    frame.src = url;
  });
}
async function waitLocale(frame, locale) {
  for(let attempts=0;attempts<120;attempts++) {
    if(frame.contentDocument?.documentElement.lang===locale && frame.contentDocument.readyState==='complete') return;
    await new Promise(resolve=>setTimeout(resolve,25));
  }
  throw Error('Language navigation timed out: ' + locale);
}
// Picture source selection may be queued after iframe layout, especially
// near the portrait aspect-ratio boundary when scrollbars appear. Wait for
// the actual media choice, decoded image, and dimensions to agree across
// two samples. A real missing or wrong source still fails within 3 seconds.
async function waitArtwork(win, doc, label) {
  const image = doc.querySelector('.hero-art img');
  const media = win.matchMedia('(max-width: 760px), (max-aspect-ratio: 6/5)');
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  let previous = null, last = '';
  for(let attempts=0; attempts<30; attempts++) {
    const compact=media.matches, expected=compact?'flight.webp':'stage.webp';
    const decoded=await Promise.race([image.decode().then(()=>true,()=>false),pause(60).then(()=>false)]);
    const source= image.currentSrc ? new URL(image.currentSrc).pathname.split('/').pop() : '';
    last=`media=${compact?'portrait':'landscape'} currentSrc=${source} width=${image.naturalWidth} complete=${image.complete} decoded=${decoded}`;
    if (decoded && image.complete && media.matches===compact &&
        source===expected && image.naturalWidth===(compact?1230:1672)) {
      const sample=`${compact}:${source}:${image.naturalWidth}`;
      if(previous===sample) return compact;
      previous=sample;
    } else previous=null;
    await pause(40);
  }
  throw Error(`${label}: brand artwork failed to settle: ${last}`);
}
async function test(locale, width) {
  const frame = document.createElement('iframe');
  frame.style.cssText = `position:fixed;top:0;left:0;width:${width}px;height:900px;border:0;display:block`;
  const initial = loadFrame(frame, locale === 'en' ? '/?lang=en' : '/zh/?lang=zh-CN');
  document.body.appendChild(frame);
  await initial;
  await waitLocale(frame, locale);
  const win = frame.contentWindow, doc = frame.contentDocument;
  // A prior in-frame CTA can scroll the outer harness. The fixed-position
  // iframe keeps every tested hero genuinely visible for its visibility-
  // gated animation. Reset only this new document's own scroll.
  win.scrollTo({top:0,behavior:'instant'});
  const label = `${locale} ${width}px`;
  const checkWidth = () => check(doc.documentElement.scrollWidth <= doc.documentElement.clientWidth,
        `${label}: horizontal overflow ${doc.documentElement.scrollWidth} > ${doc.documentElement.clientWidth}`);
  check(win.innerWidth === width, `${label}: unexpected viewport ${win.innerWidth}`);
  check(doc.documentElement.lang === locale, `${label}: wrong language`);
  const compact = await waitArtwork(win, doc, label);
  checkWidth();
  check(doc.querySelector('h1')?.getBoundingClientRect().height > 0, `${label}: missing heading`);
  const title=doc.querySelector('h1').getBoundingClientRect();
  const cta=doc.querySelector('.hero-actions .primary').getBoundingClientRect();
  check(title.left>=0 && title.right<=doc.documentElement.clientWidth && cta.left>=0 && cta.right<=doc.documentElement.clientWidth && cta.bottom<=win.innerHeight,
        `${label}: hero title or download CTA clipped`);
  check(win.getComputedStyle(doc.querySelector('.hero-copy')).display === 'flex', `${label}: CSS missing`);
  check([...doc.images].every(img => img.complete && img.naturalWidth > 0), `${label}: image missing`);
  const stage=doc.querySelector('.stage');
  check(win.getComputedStyle(stage).perspective!=='none',`${label}: perspective layer missing`);
  const canvas=doc.querySelector('[data-orbit]');
  check(canvas && (compact ? win.getComputedStyle(canvas).display==='none' : win.getComputedStyle(canvas).display!=='none'),`${label}: orbit responsive fallback failed`);
  if(!compact && win.matchMedia('(prefers-reduced-motion: no-preference)').matches && !win.navigator.connection?.saveData) {
    for(let i=0;i<40 && canvas.dataset.motion!=='active';i++) await new Promise(resolve=>setTimeout(resolve,25));
    // dump-dom uses virtual time and may not supply compositor frames.
    // Validate real Canvas setup here; continuous drawing and CPU timing
    // are independently verified with an interactive Chromium session.
    if (!(canvas.dataset.motion==='active' && canvas.width>0 && canvas.height>0)) {
      const intersection = await Promise.race([
        new Promise(resolve => {
          const observer = new win.IntersectionObserver(([entry]) => {
            observer.disconnect();resolve({ratio:entry.intersectionRatio,intersecting:entry.isIntersecting});
          }, {threshold:[0,.001]});
          observer.observe(doc.querySelector('.hero'));
        }),
        new Promise(resolve=>setTimeout(()=>resolve(null),250))
      ]);
      check(canvas.dataset.motion==='active' && canvas.width>0 && canvas.height>0,
            `${label}: orbit projection not initialized (motion=${canvas.dataset.motion}, hidden=${doc.hidden}, canvas=${canvas.width}x${canvas.height}, frame=${frame.getBoundingClientRect().top}, hero=${doc.querySelector('.hero').getBoundingClientRect().top}, parent=${innerWidth}x${innerHeight}, intersection=${JSON.stringify(intersection)})`);
    }
  }
  const notes=doc.querySelector('.release-notes details');
  check(!notes.open,`${label}: preview details default to expanded`);
  notes.querySelector('summary').click();
  check(notes.open,`${label}: preview notes are inaccessible`);
  notes.querySelector('summary').click();
  const downloads = [...doc.querySelectorAll('.download-button')];
  const tag = doc.querySelector('.release-line a').textContent.trim().split(' ')[0];
  check(downloads.length===3 && downloads.every(a=>a.href.startsWith('https://github.com/elyar-adil/uwa/releases/download/'+tag+'/')),`${label}: invalid preview links`);
  const tabs=[...doc.querySelectorAll('[data-demo-tabs] [role=tab]')];
  for(const tab of tabs) {
    tab.click();
    const active=doc.getElementById(tab.getAttribute('aria-controls'));
    check(tab.getAttribute('aria-selected')==='true' && !active.hidden && [...doc.querySelectorAll('[data-panel]')].filter(p=>!p.hidden).length===1,`${label}: demo selection failed`);
    checkWidth();
  }
  tabs[2].dispatchEvent(new win.KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true,cancelable:true}));
  check(tabs[0].getAttribute('aria-selected')==='true',`${label}: keyboard tabs failed`);
  check([...doc.styleSheets[0].cssRules].some(r=>r.conditionText==='(prefers-reduced-motion: reduce)'),`${label}: missing reduced motion support`);
  doc.querySelector('.hero-actions .primary').click();
  check(win.location.hash === '#download', `${label}: download CTA did not navigate`);
  const language = new Promise((resolve, reject) => { frame.onload = resolve; frame.onerror = reject; });
  doc.querySelector('.language').click();
  await language;
  const opposite = locale === 'en' ? 'zh-CN' : 'en';
  await waitLocale(frame, opposite);
  check(frame.contentWindow.localStorage.getItem('uwa-site-language')===opposite,`${label}: language preference not saved`);
  await loadFrame(frame,'/');
  await waitLocale(frame,opposite);
  records.push(`PASS ${label}: layout, artwork, download CTA, demo mouse/keyboard, locale and persistence`);
  result.textContent = records.join('\\n');
  frame.remove();
}
(async () => {
  try {
    for (const locale of ['en', 'zh-CN']) for (const width of [320, 390, 740, 768, 790, 1080, 1100, 1440, 1100]) await test(locale, width);
    // Fresh storage selects the browser language without changing an explicit locale page.
    localStorage.removeItem('uwa-site-language');
    const frame=document.createElement('iframe');
    const loaded=loadFrame(frame,'/');
    document.body.appendChild(frame);
    await loaded;
    await waitLocale(frame,navigator.language.toLowerCase().startsWith('zh')?'zh-CN':'en');
    records.push('PASS browser-language automatic selection');
    result.textContent=records.join('\\n');
    frame.remove();
    document.documentElement.dataset.status = 'passed';
  } catch (error) {
    document.documentElement.dataset.status = 'failed';
    result.textContent += '\\nFAIL ' + error.message;
  } finally {
    // Run Chrome with its normal clock. A synthetic virtual-time dump can
    // freeze image.decode() and the compositor. Send the actual page result
    // to the same-origin, loopback-only test server when checks finish.
    await fetch('/__uwa_test_result__', {method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({status:document.documentElement.dataset.status,text:result.textContent})
    }).catch(()=>{});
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

    def do_POST(self):
        if self.path != '/__uwa_test_result__':
            self.send_error(404)
            return
        try:
            length = int(self.headers.get('Content-Length', '0'))
            if not 0 < length <= 65536:
                raise ValueError('invalid result length')
            report = json.loads(self.rfile.read(length))
            if report.get('status') not in ('passed', 'failed') or not isinstance(report.get('text'), str):
                raise ValueError('invalid test result')
        except (ValueError, AttributeError):
            self.send_error(400)
            return
        self.send_response(204)
        self.end_headers()
        self.server.test_result = report
        self.server.test_done.set()

    def log_message(self, fmt, *args):
        pass


def stop_browser(proc):
    """Terminate the dedicated browser process group, including child helpers."""
    if os.name == 'posix':
        try:
            os.killpg(proc.pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
    elif proc.poll() is None:
        proc.terminate()
    try:
        proc.wait(timeout=5)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait()
    if os.name == 'posix':
        # The browser parent can exit before a GPU/renderer/storage helper.
        # Kill only its own new session, never unrelated browser processes.
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass


def remove_profile(profile):
    """Wait briefly for browser children to stop updating the private profile."""
    for attempt in range(12):
        try:
            shutil.rmtree(profile)
            return
        except FileNotFoundError:
            return
        except OSError:
            if attempt == 11:
                raise
            time.sleep(.2)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--site', type=Path, required=True)
    parser.add_argument('--browser', default=shutil.which('google-chrome') or shutil.which('chromium'))
    args = parser.parse_args()
    if not args.browser or not (args.site / 'index.html').is_file():
        parser.error('Chromium executable and built site are required')
    server = ThreadingHTTPServer(('127.0.0.1', 0), partial(Handler, directory=str(args.site.resolve())))
    server.test_done = Event()
    server.test_result = None
    Thread(target=server.serve_forever, daemon=True).start()
    try:
        profile = tempfile.mkdtemp(prefix='uwa-pages-chrome-')
        try:
            with tempfile.TemporaryFile() as stderr:
                # No --dump-dom or virtual-time budget: real decode, layout,
                # intersection and animation scheduling are part of the test.
                proc = subprocess.Popen([
                    args.browser, '--headless', '--disable-gpu', '--disable-dev-shm-usage',
                    '--no-sandbox', '--no-first-run', '--disable-background-networking',
                    f'--user-data-dir={profile}', '--window-size=1600,1000',
                    f'http://127.0.0.1:{server.server_port}/__uwa_responsive_test__',
                ], stdout=subprocess.DEVNULL, stderr=stderr, start_new_session=(os.name == 'posix'))
                try:
                    deadline = time.monotonic() + 60
                    while not server.test_done.wait(.1):
                        if proc.poll() is not None or time.monotonic() >= deadline:
                            break
                    report = server.test_result
                    if not report or report['status'] != 'passed':
                        stderr.seek(0)
                        log = stderr.read().decode(errors='replace')[-4000:]
                        reason = report['text'] if report else 'Browser exited or timed out without reporting.'
                        raise SystemExit(f'Responsive test failed:\n{reason}\n{log}')
                    # Keep acceptance coverage explicit even if the browser
                    # process or its reporter changes in the future.
                    lines = report['text'].splitlines()
                    viewport_passes = [line for line in lines if line.startswith(('PASS en ', 'PASS zh-CN '))]
                    if len(viewport_passes) != 18 or 'PASS browser-language automatic selection' not in lines:
                        raise SystemExit(f'Incomplete browser smoke report:\n{report["text"]}')
                    print(report['text'])
                finally:
                    stop_browser(proc)
        finally:
            remove_profile(profile)

    finally:
        server.shutdown()
        server.server_close()


if __name__ == '__main__':
    main()
