import ipaddress
import logging
from fastapi import Request
from slowapi import Limiter
from app.core.config import get_settings

logger = logging.getLogger(__name__)
settings = get_settings()

def _trusted_proxy_networks() -> tuple[ipaddress.IPv4Network | ipaddress.IPv6Network, ...]:
    """Parse configured proxy addresses, ignoring malformed entries safely."""
    networks = []
    for value in settings.trusted_proxy_ips.split(","):
        value = value.strip()
        if not value:
            continue
        try:
            networks.append(ipaddress.ip_network(value, strict=False))
        except ValueError:
            logger.warning("Ignoring malformed TRUSTED_PROXY_IPS entry: %s", value)
    return tuple(networks)


def _is_trusted_proxy(peer: str | None, networks) -> bool:
    if not peer:
        return False
    try:
        address = ipaddress.ip_address(peer)
    except ValueError:
        return False
    return any(address in network for network in networks)


def _client_from_forwarded(value: str, networks) -> str | None:
    """Find the first untrusted address from a proxy chain, right to left."""
    candidates = [item.strip() for item in value.split(",") if item.strip()]
    for candidate in reversed(candidates):
        try:
            address = ipaddress.ip_address(candidate)
        except ValueError:
            continue
        if not _is_trusted_proxy(str(address), networks):
            return str(address)
    # If every hop is trusted, retain the left-most valid client entry.
    for candidate in candidates:
        try:
            return str(ipaddress.ip_address(candidate))
        except ValueError:
            continue
    return None


def get_remote_address_proxy_aware(request: Request) -> str:
    """Return a client address without allowing spoofed production headers.

    Forwarded headers are only authoritative when the direct peer is a
    configured proxy. Development keeps accepting them for local tooling;
    production requires ``TRUSTED_PROXY_IPS`` to be set explicitly.
    """
    peer = request.client.host if request.client else None
    networks = _trusted_proxy_networks()
    trust_forwarded = settings.app_env.strip().lower() != "production" or _is_trusted_proxy(peer, networks)
    if trust_forwarded:
        forwarded_for = request.headers.get("x-forwarded-for")
        if forwarded_for:
            client = _client_from_forwarded(forwarded_for, networks)
            if client:
                return client
        real_ip = request.headers.get("x-real-ip")
        if real_ip:
            client = _client_from_forwarded(real_ip, networks)
            if client:
                return client
    return peer or "127.0.0.1"


storage_uri = "memory://"

if settings.app_env.strip().lower() != "test" and settings.redis_url:
    storage_uri = settings.redis_url

# Instantiate Limiter with native error swallowing and in-memory fallback
limiter = Limiter(
    key_func=get_remote_address_proxy_aware,
    storage_uri=storage_uri,
    swallow_errors=True,
    in_memory_fallback_enabled=True,
)
