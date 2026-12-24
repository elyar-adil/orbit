# Uwa website

The English and Chinese public landing pages are generated from one static HTML template and local CSS. No frontend packages, third-party web fonts, analytics or client-side API calls are needed.

```sh
python3 -m unittest discover -s site -p 'test_*.py'
python3 site/build.py --output /tmp/uwa-website
# Optional local browser smoke (requires Chromium or Google Chrome):
python3 site/check-responsive.py --site /tmp/uwa-website
python3 -m http.server 8000 --directory /tmp/uwa-website
```

Open `http://localhost:8000/` (English) or `http://localhost:8000/zh/` (Chinese). Keep claims consistent with the main README and actual acceptance records. The architecture diagram is an illustration, not a product screenshot.

`.github/workflows/pages.yml` publishes the static output on main website changes, twice-daily refreshes, or manual dispatch (use this immediately after a public release). In repository Settings → Pages → Build and deployment, set Source to **GitHub Actions**. The build fetches publicly released preview metadata, selects a complete release with the three expected desktop packages and checksums, and falls back to a known published release if metadata is unavailable. It never points to a new version solely because the source version marker changed. Refreshes run on main rather than release tags so the Pages environment can stay restricted to the default branch. All releases are always accessible through the stable Releases link.

Before upload, the Pages workflow exercises both languages at actual 320, 390, 768 and 1440px Chromium frame widths. It fails on horizontal overflow, missing CSS/images, invalid download links, or broken section and locale navigation. Test-only content is never deployed.
