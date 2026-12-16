"""
Lightweight stdlib-only password hashing (PBKDF2-HMAC-SHA256) and HMAC-SHA256 signed bearer tokens.
"""
import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from tempfile import NamedTemporaryFile
from typing import Optional

from app.config import settings

_LEGACY_SECRET = "zhixu-ai-stem-platform-local-secret-2026"
_WEAK = {"", "replace_with_a_long_random_secret", "change_this_to_a_64_char_random_secret_key", _LEGACY_SECRET}


def get_signing_secret() -> bytes:
    key = os.getenv("AUTH_SECRET_KEY", settings.auth_secret_key).strip()
    if settings.app_mode.lower() == "production" and (key in _WEAK or len(key) < 32):
        raise RuntimeError("生产环境必须在 .env 中配置高强度随机 AUTH_SECRET_KEY（至少 32 位）")
    if key not in _WEAK:
        return key.encode()
    root = settings.data_root_path
    if root is None:
        return _LEGACY_SECRET.encode()

    root.mkdir(parents=True, exist_ok=True)
    path = root / ".orrery_secret_key"
    if not path.exists():
        # Publish only a complete key, even if multiple workers start together.
        with NamedTemporaryFile(dir=root, delete=False) as tmp:
            tmp.write(secrets.token_hex(32).encode())
        try:
            if os.name == "nt":
                # Windows rename refuses overwrite and works on FAT/exFAT.
                os.rename(tmp.name, path)
            else:
                os.link(tmp.name, path)
        except FileExistsError:
            pass
        finally:
            if os.path.exists(tmp.name):
                os.unlink(tmp.name)
    key = path.read_text(encoding="ascii").strip()
    if len(key) < 32 or key in _WEAK:
        raise RuntimeError("Invalid .orrery_secret_key")
    return key.encode()


def validate_production_security() -> None:
    if settings.app_mode.lower() == "production":
        get_signing_secret()


_TOKEN_TTL_SECONDS = 60 * 60 * 24 * 30  # 30 days


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 120_000)
    return f"pbkdf2_sha256${salt}${dk.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    if not stored_hash or "$" not in stored_hash:
        return False
    parts = stored_hash.split("$")
    if len(parts) != 3 or parts[0] != "pbkdf2_sha256":
        return False
    _, salt, expected_hex = parts
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 120_000)
    return hmac.compare_digest(dk.hex(), expected_hex)


def _b64url_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64url_decode(encoded: str) -> bytes:
    pad = "=" * ((4 - len(encoded) % 4) % 4)
    return base64.urlsafe_b64decode(encoded + pad)


def create_access_token(user_id: str, role: str) -> str:
    payload = {
        "sub": user_id,
        "role": role,
        "exp": int(time.time()) + _TOKEN_TTL_SECONDS,
    }
    body = _b64url_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    sig = _b64url_encode(hmac.new(get_signing_secret(), body.encode("ascii"), hashlib.sha256).digest())
    return f"{body}.{sig}"


def decode_access_token(token: str) -> Optional[dict]:
    if not token or not token.isascii() or "." not in token:
        return None
    parts = token.strip().split(".")
    if len(parts) != 2:
        return None
    body, sig = parts
    expected_sig = _b64url_encode(hmac.new(get_signing_secret(), body.encode("ascii"), hashlib.sha256).digest())
    if not hmac.compare_digest(sig, expected_sig):
        return None
    try:
        payload = json.loads(_b64url_decode(body).decode("utf-8"))
        if not isinstance(payload, dict) or not payload.get("sub"):
            return None
        if int(payload.get("exp", 0)) < int(time.time()):
            return None
        return payload
    except Exception:
        return None
