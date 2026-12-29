#!/usr/bin/env python3
"""Package RefinedStorage_BP and RefinedStorage_RP into RefinedStorage-Bedrock.mcaddon."""

import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "RefinedStorage-Bedrock.mcaddon"
PACK_DIRS = ["RefinedStorage_BP", "RefinedStorage_RP"]


def main():
    """Zip the BP and RP directories into a distributable .mcaddon bundle."""
    if OUT.exists():
        OUT.unlink()

    file_count = 0
    with zipfile.ZipFile(OUT, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for pack_name in PACK_DIRS:
            pack_dir = ROOT / pack_name
            for path in sorted(pack_dir.rglob("*")):
                if path.is_file():
                    arcname = path.relative_to(ROOT).as_posix()
                    zf.write(path, arcname)
                    file_count += 1

    size_kb = OUT.stat().st_size / 1024
    print(f"Built {OUT.name} ({file_count} files, {size_kb:.1f} KB)")


if __name__ == "__main__":
    main()
