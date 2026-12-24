"""Validate explicit preview release intent and platform assets."""
from pathlib import Path
import argparse
import hashlib
import json
import plistlib
import re
import subprocess
import sys
import tomllib
import zipfile


def metadata(root):
    marker = json.loads((root / "release-preview.json").read_text())
    version, tag = marker["version"], marker["tag"]
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
        raise ValueError("Invalid release version")
    if not re.fullmatch(rf"v{re.escape(version)}-preview\.[1-9][0-9]*", tag):
        raise ValueError("Preview tag must match the exact version")
    tauri = json.loads((root / "src-tauri/tauri.conf.json").read_text())
    cargo = tomllib.loads((root / "src-tauri/Cargo.toml").read_text())
    if tauri["version"] != version or cargo["package"]["version"] != version:
        raise ValueError("Tauri, Cargo and release marker versions do not match")
    if marker.get("publish_mode","auto") not in ("auto","manual"):
        raise ValueError("Unknown preview publication mode")
    if not isinstance(marker["notes"], str) or not marker["notes"].strip():
        raise ValueError("Release notes are required")
    return marker


def assets(directory, version):
    mac = directory / "Uwa-tauri-mac-arm64.zip"
    windows = list(directory.glob("*.exe"))
    linux = list(directory.glob("*.deb"))
    if len(windows) != 1 or len(linux) != 1 or not mac.is_file():
        raise ValueError("Expected exactly one Apple Silicon ZIP, Windows EXE and Linux DEB")
    win, deb = windows[0], linux[0]
    if win.name != f"Uwa_{version}_x64-setup.exe":
        raise ValueError("Unexpected Windows installer name/version/architecture")
    if deb.name != f"Uwa_{version}_amd64.deb":
        raise ValueError("Unexpected Linux installer name/version/architecture")
    with win.open("rb") as f:
        if f.read(2) != b"MZ":
            raise ValueError("Windows installer is not a PE executable")
    if subprocess.check_output(["dpkg-deb", "-f", deb, "Version"], text=True).strip() != version:
        raise ValueError("Linux package version mismatch")
    if subprocess.check_output(["dpkg-deb", "-f", deb, "Architecture"], text=True).strip() != "amd64":
        raise ValueError("Linux package architecture mismatch")
    with zipfile.ZipFile(mac) as archive:
        if archive.testzip():
            raise ValueError("Corrupt macOS app archive")
        info = plistlib.loads(archive.read("Uwa.app/Contents/Info.plist"))
        if info.get("CFBundleShortVersionString") != version:
            raise ValueError("macOS bundle version mismatch")
        binary = info.get("CFBundleExecutable")
        if not binary or f"Uwa.app/Contents/MacOS/{binary}" not in archive.namelist():
            raise ValueError("macOS executable missing")
    return sorted([mac, win, deb])


def checksum(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--assets", type=Path)
    parser.add_argument("--notes", type=Path)
    args = parser.parse_args()
    marker = metadata(args.root)
    if args.notes:
        args.notes.write_text(marker["notes"] + "\n", encoding="utf-8")
    if args.assets:
        paths = assets(args.assets, marker["version"])
        (args.assets / "SHA256SUMS.txt").write_text(
            "".join(f"{checksum(p)}  {p.name}\n" for p in paths), encoding="utf-8"
        )
    print(f"version={marker['version']}")
    print(f"tag={marker['tag']}")
    print(f"publish_mode={marker.get('publish_mode','auto')}")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, OSError, subprocess.CalledProcessError, zipfile.BadZipFile) as error:
        print(f"Release validation failed: {error}", file=sys.stderr)
        sys.exit(1)
