# Uwa website

A product landing page in English and Chinese, generated from one HTML template. The full-bleed 3D swallow artwork (generated brand illustrations, not UI screenshots), CSS and local motion scripts are local; there are no external fonts, analytics, client-side API calls or frontend packages. The root selects Chinese for a Chinese browser locale unless the visitor previously chose a language. Explicit language links work even without storage access. The interactive collaboration diagram is intentionally illustrative, not a live agent session.

```sh
python3 -m unittest discover -s site -p 'test_*.py'
python3 site/build.py --output /tmp/uwa-website
# Optional local browser smoke (requires Chromium or Google Chrome):
python3 site/check-responsive.py --site /tmp/uwa-website
python3 -m http.server 8000 --directory /tmp/uwa-website
```

Open `http://localhost:8000/` or `http://localhost:8000/zh/`. The full-bleed
scene uses locally optimized WebP illustrations of Uwa's swallow, not live
product UI or a realtime swallow mesh. `orbit.js` renders genuine 3D orbit
positions through a perspective projection in Canvas 2D. Its camera follows
pointer/scroll, rendering at most 30fps while visible with a capped pixel
density. Mobile and portrait tablets, reduced-motion, data-saving and unsupported Canvas modes
retain a static image. Scrolling reveals the compact workflow and download
stages; these remain fully usable without animation. The old UI capture and
reproduction script remain in the repository but are not deployed.

Keep claims consistent with the main README and actual acceptance records. `.github/workflows/pages.yml` deploys main website changes, twice-daily preview refreshes, or manual dispatch (use this immediately after a public release). Repository Settings → Pages → Build and deployment must be **GitHub Actions**. The build selects a complete public preview with all three expected desktop packages and checksums and falls back to a known published release if metadata is unavailable; it never points to an unpublished source version marker. Refreshes run on main so the deployment environment stays restricted to the default branch. The stable Releases link always remains available.

Before upload, the Pages workflow exercises both languages at actual 320, 390, 740, 768, 790, 1080, 1100 and 1440px Chromium frame widths. It fails on horizontal overflow, missing CSS/brand artwork, invalid download links, broken section navigation, mouse/keyboard workflow controls, expanded preview notes, perspective layer, or locale switching/persistence. Test content is never deployed.
