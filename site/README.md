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

Keep claims consistent with the main README and actual acceptance records.
`.github/workflows/pages.yml` refreshes automatically when a complete public
preview is published or edited, and when either verified desktop publishing
workflow completes its actual publish job. GitHub suppresses release events
created using its automatic workflow token, so the latter trigger checks the
exact publishing attempt, main-branch source metadata and public tag/packages
before requesting a Pages build. The gate only reads metadata; a separate job
dispatches the fixed Pages workflow on main with job-scoped Actions permission.
Manual builds which skip publishing, drafts, incomplete releases and failed
publisher runs do not initiate a deployment.

The regular main website-change trigger, twice-daily refresh and manual
dispatch remain available as backup for missed events or late asset uploads.
Repository Settings → Pages → Build and deployment must be **GitHub Actions**.
The deployment selects the newest complete public preview with all three
expected desktop assets and SHA256SUMS.txt. If release metadata cannot be
retrieved or no complete public preview is found, the deployment fails closed
rather than replacing the previous website with stale links. Offline local
builds still support a previously verified public fallback. No build reads an
unpublished source version marker as a download target. The stable Releases
link always remains available.

For the event semantics, see [GitHub Actions events](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#release)
and [automatic token behavior](https://docs.github.com/en/actions/concepts/security/github_token#when-github_token-triggers-workflow-runs).

Before upload, the Pages workflow exercises both languages at actual 320, 390, 740, 768, 790, 1080, 1100 and 1440px Chromium frame widths. It fails on horizontal overflow, missing CSS/brand artwork, invalid download links, broken section navigation, mouse/keyboard workflow controls, expanded preview notes, perspective layer, or locale switching/persistence. Test content is never deployed.
