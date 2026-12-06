import base64
import hashlib
import http.client
import socket
import ssl
from datetime import datetime, timezone
from datetime import timedelta
from email.utils import format_datetime

from celery import shared_task
from django.conf import settings
from django.utils import timezone as django_timezone

from .models import Delivery
from .security import validate_remote_url


def _signed_headers(url, body, key_id):
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding
    parsed, _ = validate_remote_url(url)
    date = format_datetime(datetime.now(timezone.utc), usegmt=True)
    digest = "SHA-256=" + base64.b64encode(hashlib.sha256(body).digest()).decode()
    host = parsed.hostname
    path = parsed.path or "/"
    if parsed.query:
        path += "?" + parsed.query
    signing_string = f"(request-target): post {path}\nhost: {host}\ndate: {date}\ndigest: {digest}"
    private_key = serialization.load_pem_private_key(settings.ACTIVITYPUB_PRIVATE_KEY.replace("\\n", "\n").encode(), password=None)
    signature = base64.b64encode(private_key.sign(signing_string.encode(), padding.PKCS1v15(), hashes.SHA256())).decode()
    return {"Host": host, "Date": date, "Digest": digest, "Content-Type": "application/activity+json", "User-Agent": "Elsewhere/0.1 (+ActivityPub)", "Signature": f'keyId="{key_id}",algorithm="rsa-sha256",headers="(request-target) host date digest",signature="{signature}"'}


def _post_pinned_https(url, body, headers):
    parsed, address = validate_remote_url(url)
    class PinnedHTTPSConnection(http.client.HTTPSConnection):
        def connect(self):
            raw_socket = socket.create_connection((address, self.port), self.timeout)
            self.sock = self._context.wrap_socket(raw_socket, server_hostname=parsed.hostname)
    connection = PinnedHTTPSConnection(parsed.hostname, port=443, timeout=10, context=ssl.create_default_context())
    path = parsed.path or "/"
    if parsed.query:
        path += "?" + parsed.query
    try:
        connection.request("POST", path, body=body, headers=headers)
        response = connection.getresponse()
        status_code = response.status
        response.read(1024)
        return status_code
    finally:
        connection.close()


@shared_task(bind=True, max_retries=8)
def deliver_activity(self, delivery_id):
    delivery = Delivery.objects.select_related("activity").get(pk=delivery_id)
    if delivery.delivered_at:
        return "already delivered"
    try:
        body = __import__("json").dumps(delivery.activity.payload, separators=(",", ":")).encode()
        headers = _signed_headers(delivery.inbox_url, body, delivery.activity.actor_uri + "#main-key")
        status_code = _post_pinned_https(delivery.inbox_url, body, headers)
        if 200 <= status_code < 300:
            delivery.delivered_at = django_timezone.now()
            delivery.last_error = ""
            delivery.save(update_fields=["delivered_at", "last_error"])
            return "delivered"
        raise RuntimeError(f"Remote inbox returned HTTP {status_code}.")
    except Exception as exc:
        delivery.attempts += 1
        delivery.last_error = str(exc)[:500]
        delay = min(3600, 30 * (2 ** min(delivery.attempts - 1, 7)))
        from datetime import timedelta
        delivery.next_attempt_at = django_timezone.now() + timedelta(seconds=delay)
        delivery.save(update_fields=["attempts", "last_error", "next_attempt_at"])
        raise self.retry(exc=exc, countdown=delay)


@shared_task
def retry_due_deliveries():
    due = Delivery.objects.filter(delivered_at__isnull=True, attempts__lt=9, next_attempt_at__lte=django_timezone.now() - timedelta(minutes=2)).values_list("pk", flat=True)[:500]
    for delivery_id in due:
        deliver_activity.delay(delivery_id)
