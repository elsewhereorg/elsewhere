"""Rules shared by the notification inbox and push delivery."""


def hidden_actor_ids(recipient):
    """Users whose activity the recipient should not be notified about: anyone they blocked or muted, and anyone who blocked them."""
    from apps.moderation.models import UserRelation

    blocked_or_muted = UserRelation.objects.filter(owner=recipient, kind__in=[UserRelation.Kind.BLOCK, UserRelation.Kind.MUTE]).values_list("target_id", flat=True)
    blocked_me = UserRelation.objects.filter(target=recipient, kind=UserRelation.Kind.BLOCK).values_list("owner_id", flat=True)
    return set(blocked_or_muted) | set(blocked_me)


def actor_is_hidden(recipient, actor_id):
    return actor_id is not None and actor_id in hidden_actor_ids(recipient)
