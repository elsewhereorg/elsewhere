from .models import Activity, Delivery


def queue_activity(*, activity_id, activity_type, actor_uri, payload, inbox_urls):
    """Persist an outbound ActivityStreams activity and its idempotent deliveries."""
    activity, _ = Activity.objects.get_or_create(
        activity_id=activity_id,
        defaults={"activity_type": activity_type, "actor_uri": actor_uri, "payload": payload, "direction": "out"},
    )
    deliveries = [Delivery.objects.get_or_create(activity=activity, inbox_url=url)[0] for url in set(inbox_urls)]
    from .tasks import deliver_activity
    for delivery in deliveries:
        if not delivery.delivered_at:
            deliver_activity.delay(delivery.pk)
    return activity, deliveries
