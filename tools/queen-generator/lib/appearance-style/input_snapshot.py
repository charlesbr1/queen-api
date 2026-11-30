import hashlib
from pathlib import Path

_UNBOUND = object()

def digest_bytes(data):
    return hashlib.sha256(data).hexdigest()


def read_snapshot(file, expected_sha256=_UNBOUND):
    """Hash and decode the same owned bytes, even if an editor replaces a path."""
    data = Path(file).read_bytes()
    if expected_sha256 is not _UNBOUND and digest_bytes(data) != expected_sha256:
        raise ValueError('Reviewed input changed: ' + str(file))
    return data
