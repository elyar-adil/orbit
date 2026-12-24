"""Synthetic validator fixtures only; actual platform payloads come from Actions."""
import importlib.util
import json
from pathlib import Path
import plistlib
import subprocess
import tempfile
import unittest
import zipfile

spec=importlib.util.spec_from_file_location("release_preview",Path(__file__).with_name("release-preview.py"))
release=importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)


class ReleasePreviewTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name)
        (self.root/"src-tauri").mkdir()
        self.v="2.0.10"
        (self.root/"release-preview.json").write_text(json.dumps({"version":self.v,"tag":"v2.0.10-preview.11","notes":"test"}))
        (self.root/"src-tauri/tauri.conf.json").write_text(json.dumps({"version":self.v}))
        (self.root/"src-tauri/Cargo.toml").write_text(f'[package]\nversion="{self.v}"\n')
    def fixtures(self,mac_version=None):
        directory=self.root/"assets"
        directory.mkdir()
        with zipfile.ZipFile(directory/"Uwa-tauri-mac-arm64.zip","w") as z:
            z.writestr("Uwa.app/Contents/Info.plist",plistlib.dumps({"CFBundleShortVersionString":mac_version or self.v,"CFBundleExecutable":"uwa"}))
            z.writestr("Uwa.app/Contents/MacOS/uwa",b"fixture")
        (directory/f"Uwa_{self.v}_x64-setup.exe").write_bytes(b"MZfixture")
        deb=self.root/"deb"
        (deb/"DEBIAN").mkdir(parents=True)
        (deb/"DEBIAN/control").write_text(f"Package: uwa\nVersion: {self.v}\nArchitecture: amd64\nMaintainer: Fixture\nDescription: Validator fixture\n")
        subprocess.run(["dpkg-deb","--build",deb,directory/f"Uwa_{self.v}_amd64.deb"],check=True,capture_output=True)
        return directory
    def test_metadata(self):
        self.assertEqual(release.metadata(self.root)["version"],self.v)
        (self.root/"src-tauri/Cargo.toml").write_text('[package]\nversion="1.0.0"\n')
        with self.assertRaisesRegex(ValueError,"do not match"): release.metadata(self.root)
    def test_assets(self):
        files=self.fixtures()
        self.assertEqual(len(release.assets(files,self.v)),3)
        (files/f"Uwa_{self.v}_x64-setup.exe").unlink()
        with self.assertRaisesRegex(ValueError,"exactly one"): release.assets(files,self.v)
    def test_wrong_mac_version(self):
        with self.assertRaisesRegex(ValueError,"macOS bundle version mismatch"):
            release.assets(self.fixtures("1.0.0"),self.v)


if __name__ == "__main__":
    unittest.main()
