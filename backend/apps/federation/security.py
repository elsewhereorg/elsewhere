import ipaddress
import socket
from urllib.parse import urlparse


def validate_remote_url(url):
    """Reject non-public federation destinations before making an outbound request."""
    parsed = urlparse(url)
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
        raise ValueError("Federation destinations must be credential-free HTTPS URLs.")
    if parsed.port not in (None, 443):
        raise ValueError("Federation destinations may use only port 443.")
    host = parsed.hostname.rstrip(".").lower()
    if host in {"localhost", "localhost.localdomain"} or host.endswith((".localhost", ".local", ".internal", ".test", ".invalid")):
        raise ValueError("Local and reserved hostnames are not valid federation destinations.")
    try:
        addresses = {item[4][0] for item in socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)}
    except socket.gaierror as exc:
        raise ValueError("Federation host could not be resolved.") from exc
    if not addresses or any(not ipaddress.ip_address(address).is_global for address in addresses):
        raise ValueError("Federation destinations must resolve exclusively to public IP addresses.")
    return parsed, sorted(addresses)[0]
