# Uwa website

A product landing page in English and Chinese, generated from one HTML template. CSS and the tiny locale/workflow interaction script are local; there are no external fonts, analytics, client-side API calls or frontend packages. The root selects Chinese for a Chinese browser locale unless the visitor previously chose a language. Explicit language links work even without storage access. The interactive collaboration diagram is intentionally illustrative, not a live agent session.

```sh
python3 -m unittest discover -s site -p 'test_*.py'
python3 site/build.py --output /tmp/uwa-website
# Optional local browser smoke (requires Chromium or Google Chrome):
python3 site/check-responsive.py --site /tmp/uwa-website
python3 -m http.server 8000 --directory /tmp/uwa-website
```

Open `http://localhost:8000/` or `http://localhost:8000/zh/`. The screenshot is a genuine Electron window at main `28c38439567963d11541e235e1bbd20fefa646e2`, captured with the real Uwa UI using a synthetic Atlas Git project and deterministic local test adapter (no actual model call, no private messages). The adapter runs real fixture tests and displays their exit status. To reproduce on Linux after `npm ci && npm run build`:

```sh
UWA_SCREENSHOT=/tmp/uwa-workspace.png node_modules/.bin/electron --no-sandbox --headless --ozone-platform=headless --ozone-override-screen-size=1600,1000 site/capture-workspace.cjs
```

Keep claims consistent with the main README and actual acceptance records. `.github/workflows/pages.yml` deploys main website changes, twice-daily preview refreshes, or manual dispatch (use this immediately after a public release). Repository Settings → Pages → Build and deployment must be **GitHub Actions**. The build selects a complete public preview with all three expected desktop packages and checksums and falls back to a known published release if metadata is unavailable; it never points to an unpublished source version marker. Refreshes run on main so the deployment environment stays restricted to the default branch. The stable Releases link always remains available.

Before upload, the Pages workflow exercises both languages at actual 320, 390, 768 and 1440px Chromium frame widths. It fails on horizontal overflow, missing CSS/real screenshot, invalid download links, broken section navigation, mouse/keyboard workflow controls, or locale switching/persistence. Test content is never deployed.
