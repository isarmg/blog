#!/usr/bin/env python3
"""Publish a completed archive and its checksum into a local output directory."""
import os
from pathlib import Path
import sys


def publish(staged: Path, output: Path, name: str) -> None:
    checksum = 'SHA256SUMS'
    if Path(name).name != name or name in ('', '.', '..', checksum):
        raise ValueError('invalid package archive name')
    for path in (staged / name, staged / checksum):
        with path.open('rb') as source:
            os.fsync(source.fileno())

    directory = os.open(output, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.link(staged / name, name, dst_dir_fd=directory)
        try:
            # Make the archive durable before making its checksum visible.
            os.fsync(directory)
            os.link(staged / checksum, checksum, dst_dir_fd=directory)
        except OSError as operation:
            try:
                published = os.stat(name, dir_fd=directory, follow_symlinks=False)
                if os.path.samestat(published, (staged / name).stat()):
                    os.unlink(name, dir_fd=directory)
                    os.fsync(directory)
            except OSError as cleanup:
                raise ExceptionGroup('Package publication and cleanup failed', [operation, cleanup]) from None
            raise
        os.fsync(directory)
    finally:
        os.close(directory)


if __name__ == '__main__':
    publish(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3])
