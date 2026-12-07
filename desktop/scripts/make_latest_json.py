"""Builds latest.json for the in-app updater from a release folder.

Usage: make_latest_json.py <release-dir> <tag> <owner/repo>

For each platform it needs the update bundle plus its .sig file:
  windows-x86_64  -> *_windows-x86_64.setup.exe   (+ .sig), format nsis
  macos-*         -> *_macos-*.app.tar.gz          (+ .sig), format app
  linux-x86_64    -> *_linux-x86_64.AppImage       (+ .sig), format appimage
Platforms without a signature are skipped (unsigned builds can't auto-update).
"""

import datetime
import json
import pathlib
import sys

BUNDLE_SUFFIX = {"nsis": ".setup.exe", "app": ".app.tar.gz", "appimage": ".AppImage"}


def main() -> int:
    folder, tag, repo = pathlib.Path(sys.argv[1]), sys.argv[2], sys.argv[3]
    version = tag.removeprefix("desktop-v")
    platforms = {}
    for marker in sorted(folder.glob("*.update-format")):
        fmt = marker.read_text().strip()
        base = marker.name.removesuffix(".update-format")
        # "Logistic-PDF-Editor_<version>_<platform>"; platforms contain "_" (x86_64).
        platform = base.split("_", 2)[2]
        bundle = folder / f"{base}{BUNDLE_SUFFIX[fmt]}"
        sig = folder / f"{bundle.name}.sig"
        if not bundle.exists() or not sig.exists():
            print(f"skip {platform}: no signed update bundle")
            continue
        platforms[platform] = {
            "url": f"https://github.com/{repo}/releases/download/{tag}/{bundle.name}",
            "signature": sig.read_text().strip(),
            "format": fmt,
        }
    if not platforms:
        print("No signed bundles; latest.json not written (in-app updates stay off).")
        return 0
    notes_file = pathlib.Path("desktop/RELEASE_NOTES.md")
    latest = {
        "version": version,
        "notes": notes_file.read_text().strip() if notes_file.exists() else "",
        "pub_date": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "platforms": platforms,
    }
    (folder / "latest.json").write_text(json.dumps(latest, indent=2))
    print(f"latest.json: {', '.join(platforms)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
