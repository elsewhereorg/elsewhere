from django.conf import settings
from django.db import transaction
from django.db.models.signals import post_save
from django.dispatch import receiver

from .models import Notification


@receiver(post_save, sender=Notification, dispatch_uid="core.push_on_notification")
def queue_push_for_notification(sender, instance, created, **kwargs):
    if not created or not settings.PUSH_ENABLED:
        return
    from .tasks import send_push_for_notification
    pk = instance.pk
    transaction.on_commit(lambda: send_push_for_notification.delay(pk))
