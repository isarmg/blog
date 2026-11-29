#!/usr/bin/env python3
"""Verify Cargo's vendored package inventory and file checksums offline."""

import hashlib
import json
from pathlib import Path
import sys
import tomllib

ROOT = Path(__file__).resolve().parents[2]
REGISTRY = "registry+https://github.com/rust-lang/crates.io-index"


def verify(root: Path) -> int:
    packages = tomllib.loads((root / "Cargo.lock").read_text())["package"]
    locked = {}
    for package in packages:
        if "source" not in package:
            continue
        name = f"{package['name']}-{package['version']}"
        if package["source"] != REGISTRY:
            raise ValueError(f"Unexpected Cargo source for {name}")
        locked[name] = package["checksum"]

    vendor = root / "vendor"
    if vendor.is_symlink() or {path.name for path in vendor.iterdir()} != locked.keys():
        raise ValueError("vendor/ differs from Cargo.lock")
    for name, checksum in sorted(locked.items()):
        directory = vendor / name
        inventory = directory / ".cargo-checksum.json"
        if directory.is_symlink() or inventory.is_symlink():
            raise ValueError(f"Symbolic link in vendor/{name}")
        receipt = json.loads(inventory.read_bytes())
        if receipt["package"] != checksum:
            raise ValueError(f"Package checksum differs for {name}")
        files = receipt["files"]
        seen = set()
        for path in directory.rglob("*"):
            if path.is_symlink():
                raise ValueError(f"Symbolic link in {path.relative_to(root)}")
            if path == inventory or path.is_dir():
                continue
            relative = path.relative_to(directory).as_posix()
            if relative not in files or not path.is_file():
                raise ValueError(f"Unexpected vendor file {path.relative_to(root)}")
            with path.open("rb") as stream:
                if hashlib.file_digest(stream, "sha256").hexdigest() != files[relative]:
                    raise ValueError(f"Checksum differs for {path.relative_to(root)}")
            seen.add(relative)
        if seen != files.keys():
            missing = ", ".join(sorted(files.keys() - seen))
            raise ValueError(f"Missing files from vendor/{name} ({missing})")
    return len(locked)


if __name__ == "__main__":
    try:
        count = verify(ROOT)
    except (OSError, KeyError, TypeError, ValueError) as error:
        sys.exit(f"Vendor verification failed ({error})")
    print(f"Verified {count} vendored crates against Cargo.lock")
