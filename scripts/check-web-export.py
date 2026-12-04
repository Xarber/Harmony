#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Check the production export and its initial JavaScript budget."""
import json
import struct
from pathlib import Path

root = Path(__file__).resolve().parents[1]
export = root / "web/dist"
manifest = json.loads((export / "manifest.webmanifest").read_text())
build = json.loads((export / "build.json").read_text())
budget = json.loads((root / "Config/performance-budgets.json").read_text())
files = ["index.html", "app/index.html", "sw.js", "releases.html", "releases.json"]
files.extend(icon["src"].lstrip("/") for icon in manifest["icons"])
if missing := [file for file in files if not (export / file).is_file()]:
    raise SystemExit(f"Missing export files: {', '.join(missing)}")
if manifest["start_url"] != "/app/" or manifest["display"] != "standalone":
    raise SystemExit("Invalid installation entry or display mode")
if not build["production"] or (export / "tests").exists() or (export / "app/sample-library.js").exists():
    raise SystemExit("Production export contains development configuration")
captures = json.loads((root / "Config/screenshot-manifest.json").read_text())["web"]
for device, viewport in captures["viewports"].items():
    for scene in captures["scenes"]:
        name = f"{device}-{scene}.png"
        with (export / "assets/screenshots" / name).open("rb") as image:
            header = image.read(24)
        expected = (viewport["width"], viewport["height"])
        if header[:8] != b"\x89PNG\r\n\x1a\n" or struct.unpack(">II", header[16:24]) != expected:
            raise SystemExit(f"Screenshot format or dimensions do not match the manifest: {name}")
# The account backup module is loaded only by an explicit cloud action.
lazy_modules = {"app/account-backup.js"}
size = sum(file.stat().st_size for file in export.rglob("*.js")
           if file.name != "sw.js" and file.relative_to(export).as_posix() not in lazy_modules)
limit = budget["web"]["initialJavaScriptBytes"]
if size > limit:
    raise SystemExit(f"JavaScript budget exceeded: {size} of {limit} bytes")
print(f"Production export verified, JavaScript {size} of {limit} bytes")
