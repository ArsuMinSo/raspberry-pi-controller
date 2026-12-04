import re

import paramiko
from sqlalchemy import func
from sqlalchemy.orm import Query

_MAC_RE = re.compile(r"^([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$")
_POS_RE = re.compile(r"^(\d{2}-\d{3}|\d{1,10})$")
_PI_VERSION_RE = re.compile(r"raspberry pi (\d+)", re.IGNORECASE)

# Shared by GET /fleet/history and GET /pi/{position}/history.
HISTORY_RANGE_SECONDS: dict[str, int] = {"24h": 86400, "7d": 7 * 86400, "30d": 30 * 86400}
HISTORY_BUCKET_SECONDS: dict[str, int] = {"24h": 3600, "7d": 6 * 3600, "30d": 86400}


def normalise_mac(mac: str) -> str:
    m = mac.lower().strip()
    if not _MAC_RE.match(m):
        raise ValueError(f"Invalid MAC address: {mac}")
    return m


def is_valid_mac(mac: str) -> bool:
    return bool(_MAC_RE.match(mac))


def extract_pi_version(model_line: str) -> int | None:
    m = _PI_VERSION_RE.search(model_line)
    return int(m.group(1)) if m else None


def validate_position(position: str) -> str:
    p = position.strip()
    if not _POS_RE.match(p):
        raise ValueError(f"Invalid position (number e.g. '42' or legacy XX-XXX e.g. '01-003'): {position}")
    return p


def paginate(query, page: int, limit: int):
    return query.offset((page - 1) * limit).limit(limit)


def bucket_expr(timestamp_col, bucket_s: int):
    """Floor a timestamp column to a fixed-width bucket. Shared by GET /fleet/history and GET /pi/{position}/history."""
    return func.to_timestamp(func.floor(func.extract("epoch", timestamp_col) / bucket_s) * bucket_s)


def metric_stats(base_query: Query, column) -> dict[str, float | None]:
    """Min/max/avg/median of one HealthSample column, over whatever time/Pi filters
    `base_query` already carries. Used by GET /fleet/history and GET /pi/{position}/history."""
    mn, mx, avg, med = (
        base_query.filter(column.isnot(None))
        .with_entities(func.min(column), func.max(column), func.avg(column), func.percentile_cont(0.5).within_group(column.asc()))
        .one()
    )
    return {"min": mn, "max": mx, "avg": avg, "median": med}


_KEY_TYPES = (
    paramiko.RSAKey,
    paramiko.Ed25519Key,
    paramiko.ECDSAKey,
    paramiko.DSSKey,
)


def load_private_key(path: str) -> paramiko.PKey:
    """Load SSH private key, auto-detecting type (RSA, Ed25519, ECDSA, DSS)."""
    last_exc: Exception = Exception("no key types to try")
    for key_cls in _KEY_TYPES:
        try:
            return key_cls.from_private_key_file(path)
        except Exception as e:
            last_exc = e
    raise ValueError(f"Cannot load key from {path}: {last_exc}")
