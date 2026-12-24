# Optional native Tauri titlebar diagnostic

This diagnostic consumes the already signed `Uwa-tauri-mac-arm64.zip` on the
same disposable GitHub-hosted Mac as the normal Tauri build. It never recompiles
the product or signs another candidate, never mutates a tag/release, and does
not change the packaging gate. The optional step runs **after** uploading the
canonical `mac-arm64` artifact; its separate `diagnostics-mac-titlebar` artifact
contains only window captures, measured JSON and an isolated fixture log.

```sh
# Only on a fresh GitHub-hosted macOS runner after canonical package creation:
python checks/macos-titlebar-probe.test.py
python checks/macos-titlebar-probe.py Uwa-tauri-mac-arm64.zip \
  --source "$GITHUB_SHA" --output mac-titlebar-probe
```

An existing exact-source artifact can be downloaded through the GitHub Actions
artifact connector instead of rebuilding. Verify the producing run's full
`head_sha`, successful native mac job and unexpired artifact digest before
passing the inner ZIP to this same command on a disposable hosted Mac. The
report records the actual inner SHA256 and caller-verified source SHA; those
must not be confused with the enclosing Actions artifact ZIP digest. A supplied
source string alone is **not** cryptographic provenance.

## What is tested

- The previously signed ZIP is extracted with `ditto`, and the actual app bundle
  and nested signature are verified by `codesign --verify --deep --strict`.
- The native executable starts with a fresh temporary state, home and work
  directory, no inherited credential environment, on a fresh CI VM; no real
  Uwa user profile or authenticated model is used. The system WebKit data path
  is controlled by macOS, therefore this test refuses to run on local Macs or
  self-hosted runners.
- Apple's [Quartz Window Services](https://developer.apple.com/documentation/coregraphics/quartz-window-services)
  finds exactly one visible layer-zero window matching the actual child PID
  and native app identifier. Window-only `screencapture` uses its real ID and
  validates PNG/WindowServer bounds, not the display or a simulated renderer.
- Real colored native close/minimize/zoom pixels, the persistent sidebar toggle,
  swallow and wordmark ink must be visible. The measured bounding centers must
  agree vertically within 3.5 logical points at the 26pt centerline. The
  92pt native safe zone and distinct left-to-right traffic lights are required.
- The probe uses [AXPress](https://developer.apple.com/documentation/applicationservices/1462091-axuielementperformaction)
  only when the AX button at the known hit target matches the actual prior
  accessible action label. Otherwise only a permitted
  [CGEvent.postToPid](https://developer.apple.com/documentation/coregraphics/cgevent/posttopid(_:))
  at that measured glyph center and exact foreground app/window is allowed.
  A visually disappeared then restored **Bots** heading proves actual sidebar
  state changes. All six centers must remain stationary within 2pt.
- The three screenshots are `expanded.png`, `collapsed.png`, `restored.png`;
  they contain real system window controls only. No fake traffic lights are
  drawn by the verifier.

## Honest interpretation

`result.json` must say `status: passed` **and**
`native_sidebar_toggle: passed` before describing actual Mac alignment and
interaction as verified. `status: unavailable` (exit 2) means a permission,
WindowServer, AX/input or native SDK limit blocked proof; it is not PASS.
`status: failed` (exit 1) means actual capture or test failed. No Screen
Recording or Accessibility prompts are issued; no full-display screenshot is
taken. A partial successful expanded alignment is recorded as such, never
promoted to full success. Optional CI `continue-on-error` preserves ordinary
package release checks, not a claim that the native UI was verified.

Local preflight on Linux: `python checks/macos-titlebar-probe.test.py` tests
synthetic RGB pixels at 1×/2×/3× in light/dark, including prior misaligned lights,
missing lights, drifting toggle, bad wordmark and no visible collapse. Actual
Linux Electron Mac-platform-class screenshots were used to calibrate only the
renderer glyph regions. Neither preflight proves Apple native visual behavior.
The Swift helper requires the actual macOS SDK and is intentionally not a
mandatory release gate before first native execution.
