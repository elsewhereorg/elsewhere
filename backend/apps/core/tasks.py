import json
import logging
import urllib.error
import urllib.request

from celery import shared_task
from django.conf import settings
from django.utils import timezone

from .models import Notification, PushDevice
from .notifications import actor_is_hidden

logger = logging.getLogger(__name__)

EXPO_BATCH_SIZE = 100
# Kinds whose message can carry sensitive account details; the phone gets a generic line instead.
GENERIC_KINDS = {"password_reset": "Account security update"}


class PushTransportError(Exception):
    pass


def _post_to_expo(messages):
    headers = {"Accept": "application/json", "Content-Type": "application/json"}
    if settings.EXPO_ACCESS_TOKEN:
        headers["Authorization"] = f"Bearer {settings.EXPO_ACCESS_TOKEN}"
    request = urllib.request.Request(settings.EXPO_PUSH_URL, data=json.dumps(messages).encode(), headers=headers, method="POST")
    try:
        with urllib.request.urlopen(request, timeout=10) as response:  # noqa: S310 - fixed, operator-configured URL
            return json.loads(response.read() or b"{}")
    except (urllib.error.URLError, TimeoutError, ValueError) as exc:
        raise PushTransportError(str(exc)) from exc


def build_message(notification, token, badge):
    body = GENERIC_KINDS.get(notification.kind, notification.message)
    return {
        "to": token,
        "title": settings.INSTANCE_NAME,
        "body": body,
        "sound": "default",
        "badge": badge,
        "data": {"id": notification.pk, "kind": notification.kind, "target_type": notification.target_type, "target_id": notification.target_id},
    }


@shared_task(bind=True, autoretry_for=(PushTransportError,), retry_backoff=True, max_retries=3)
def send_push_for_notification(self, notification_id):
    if not settings.PUSH_ENABLED:
        return 0
    notification = Notification.objects.filter(pk=notification_id).select_related("recipient").first()
    if notification is None or notification.read_at is not None:
        return 0
    recipient = notification.recipient
    if not recipient.is_active:
        return 0
    if actor_is_hidden(recipient, notification.actor_id):
        return 0
    devices = list(PushDevice.objects.filter(user=recipient, disabled_at__isnull=True))
    if not devices:
        return 0
    badge = Notification.objects.filter(recipient=recipient, read_at__isnull=True).count()
    sent = 0
    for start in range(0, len(devices), EXPO_BATCH_SIZE):
        batch = devices[start:start + EXPO_BATCH_SIZE]
        result = _post_to_expo([build_message(notification, device.token, badge) for device in batch])
        tickets = result.get("data") or []
        dead = []
        for device, ticket in zip(batch, tickets):
            if ticket.get("status") == "ok":
                sent += 1
            elif (ticket.get("details") or {}).get("error") == "DeviceNotRegistered":
                dead.append(device.pk)
            else:
                logger.warning("Expo push rejected for device %s: %s", device.pk, ticket.get("message"))
        if dead:
            PushDevice.objects.filter(pk__in=dead).update(disabled_at=timezone.now())
    return sent
