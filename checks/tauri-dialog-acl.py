"""Validate Tauri-generated capability and actual plugin ACL after packaging."""
import json
from pathlib import Path

root = Path(__file__).resolve().parents[1] / "src-tauri"
source = json.loads((root / "capabilities/default.json").read_text())
built = json.loads((root / "gen/schemas/capabilities.json").read_text())
manifests = json.loads((root / "gen/schemas/acl-manifests.json").read_text())

def identifiers(cap):
    return [p if isinstance(p, str) else p["identifier"] for p in cap["permissions"]]

def verify():
    assert source["windows"] == ["main"]
    assert built["desktop"]["windows"] == ["main"], "generated native dialog permission is not restricted to main"
    assert not built["desktop"].get("remote"), "dialog permission must not authorize remote web content"
    granted = [(key, p) for key, cap in built.items() for p in identifiers(cap) if p.startswith("dialog:")]
    assert granted == [("desktop", "dialog:allow-message")], f"unexpected generated dialog permissions: {granted}"
    message = manifests["dialog"]["permissions"]["allow-message"]
    assert message["commands"]["allow"] == ["message"], "compiled plugin does not map allow-message to native message command"
    assert not message["commands"].get("deny"), "message command denied by manifest"
    print("PASS generated Tauri main-window dialog:allow-message maps to native message; no open/save/default grant")

if __name__ == "__main__":
    verify()
