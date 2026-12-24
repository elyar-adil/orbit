# Native Tauri titlebar and Service acceptance

This diagnostic consumes the already signed `Uwa-tauri-mac-arm64.zip` on the
same disposable GitHub-hosted Mac as the normal Tauri build. It never recompiles
the product or signs another candidate, never mutates a tag/release, and does not rebuild or modify the candidate package. A failed or unavailable
native acceptance now fails the native build job; uploading the ZIP for
diagnosis alone is not authority to publish. The required acceptance runs **after** uploading the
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
- The native bundle launches through normal LaunchServices from a canonical
  symlink-free runner directory, using the fresh CI account’s native home and
  separate temporary Uwa state, with no inherited credential environment; no real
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
promoted to full success. The canonical macOS package workflow now requires exit 0; a separate manual
artifact diagnostic does not grant publication authority.

Local preflight on Linux: `python checks/macos-titlebar-probe.test.py` tests
synthetic RGB pixels at 1×/2×/3× in light/dark, including prior misaligned lights,
missing lights, drifting toggle, bad wordmark and no visible collapse. Actual
Linux Electron Mac-platform-class screenshots were used to calibrate only the
renderer glyph regions. Neither preflight proves Apple native visual behavior.
The Swift helper requires the actual macOS SDK; the first actual Mac run
compiled and captured a genuine WindowServer image. The corrected candidate
must pass the required native evidence before release.

## Preview 17 retry (2.0.16; no rebuild)

The initial native probe's `app.log` showed Tauri setup hook `unknown path`
and SIGABRT before the WindowServer check. The archive itself contained a
valid signed app resource layout. The first probe used the macOS temporary
path `/var/folders/…`; `/var` is a system symlink. Tauri Utils
[StartingBinary](https://github.com/tauri-apps/tauri/blob/tauri-v2.13.1/crates/tauri-utils/src/platform/starting_binary.rs)
intentionally rejects symlink ancestors on macOS and
[resource_dir](https://github.com/tauri-apps/tauri/blob/tauri-v2.13.1/crates/tauri/src/path/desktop.rs)
maps its errors to `UnknownPath`. This is the leading explanation, not proof
that the application itself crashes at a canonical normal installation path.

The retry uses a normal LaunchServices `open -W -n -a` on the unchanged signed
2.0.16 bundle from the exact original Actions artifact, extracted under the
canonical hosted runner temp directory. It records both actual bundle paths
and the runner's /Applications path, requires the exact app PID and its
bundled Node child to remain live for 5 seconds before claiming native launch,
captures the app's stdout and stderr with Rust backtraces, and records only
matching process crash reports when startup fails. Tauri's symlink security
is left intact. The manual-only `native-titlebar-preview17-retry.yml` accepts
no alternate source/archive inputs and verifies both outer and inner SHA256.
No release action or recompilation is performed.

A successful `native_launch` is a separate recorded result from actual
alignment/interaction, and screen/AX unavailability never claims geometry.

## Measured correction and required GUI boot proof

The exact Preview 17 retry normally launched the signed bundle on macOS 26.7.3
with a stable actual bundled Node child. Real screenshot: traffic lights
(x23,46,69) all y36, toggle y26.5, swallow and wordmark y26.0. Consequently
the Tauri y configuration is reduced from 38 to 28, leaving Electron y19 and
the CSS 52pt centerline unchanged. The next candidate must prove all six
centers match in expanded, collapsed and restored WindowServer images.

The retry screenshot also exposed the fresh fixture's service error toast;
its state directory had been precreated with default mode 0755. The service
correctly requires 0700 and a 0600 owner-only database. The diagnostic now
creates exactly 0700 and waits for the actual GUI boot to initialize its own
0600 DB, reads schema and empty profiles in read-only mode, verifies AX
welcome/Bots content and absence of backend error toast, then reads the same
state through the packaged Bot CLI. Only after actual GUI boot is proved does
it execute the separate signed bundled Node/PTY/IPC smoke and verify alignment.
Welcome does not start the detached daemon; absent daemon.json is recorded
as not-started, not a false cleanup failure.

## Native text extraction recheck on the same corrected package

The first y=28 candidate's exact native launch and GUI-created private DB
passed, but WKWebView exposed a 140-node AX tree without the expected plain
welcome/Bots strings; the old probe stopped before actual pixel capture.
The corrected diagnostic retains WindowServer expanded PNG immediately,
saves bounded AX role/text/attributed-string observations and uses Apple's
on-device Vision OCR over that exact window PNG in Simplified Chinese and
English. Either genuine text source must show the actual welcome and Bots
labels; an observed backend error in either fails. It is not enough to
have an empty/error-free AX tree. The private DB, same-state CLI and packaged
Node/PTY tests remain mandatory; actual expanded/collapsed/restored geometry
is measured before the final visible-text assertion so a text extraction
failure can never again conceal measured native alignment.

The manual `native-titlebar-preview17-recheck.yml` consumes only the
unchanged signed package from source 98e3e3a, original run 51571482971 and
Mac artifact 17762876489; verifies successful compile/sign/upload and the
only failed native acceptance step, and reuses both exact archive hashes.
It never recompiles or publishes.
