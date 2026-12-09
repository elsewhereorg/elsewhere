"""Rules shared by the notification inbox and push delivery."""
import re



def hidden_actor_ids(recipient):
    """Users whose activity the recipient should not be notified about: anyone they blocked or muted, and anyone who blocked them."""
    from apps.moderation.models import UserRelation

    blocked_or_muted = UserRelation.objects.filter(owner=recipient, kind__in=[UserRelation.Kind.BLOCK, UserRelation.Kind.MUTE]).values_list("target_id", flat=True)
    blocked_me = UserRelation.objects.filter(target=recipient, kind=UserRelation.Kind.BLOCK).values_list("owner_id", flat=True)
    return set(blocked_or_muted) | set(blocked_me)


def actor_is_hidden(recipient, actor_id):
    return actor_id is not None and actor_id in hidden_actor_ids(recipient)


# Handles are slugs; a mention must not be glued to a word, an email address or a path.
MENTION_RE = re.compile(r"(?<![\w@/.])@([A-Za-z0-9_-]{1,30})")
MAX_MENTIONS = 10


def notification_category(kind):
    if kind in {"mention"}:
        return "mentions"
    if kind in {"announcement", "world_role", "world_invite", "event"}:
        return "worlds"
    if kind in {"moderation"}:
        return "moderation"
    if kind in {"password_reset", "password_reset_approved", "security"}:
        return "system"
    return "social"


def notifications_enabled(recipient, kind):
    category = notification_category(kind)
    if category == "system":
        return True
    preferences = recipient.notification_preferences or {}
    return preferences.get(category, True) is not False


def mentioned_handles(text):
    """Distinct handles mentioned in text, in order of first appearance, capped to stop notification spam."""
    seen = []
    for handle in MENTION_RE.findall(text or ""):
        lowered = handle.lower()
        if lowered not in seen:
            seen.append(lowered)
        if len(seen) >= MAX_MENTIONS:
            break
    return seen


def notify_mentions(*, actor, text, message, target_type, target_id, can_view, skip_ids=()):
    """Notify each active user mentioned in text who can see the content, except the actor and skip_ids.

    can_view(user) decides visibility so a mention can never reveal followers-only or private content.
    Returns the users notified.
    """
    from django.contrib.auth import get_user_model

    from .models import Notification

    handles = mentioned_handles(text)
    if not handles:
        return []
    candidates = get_user_model().objects.filter(handle__in=handles, is_active=True).exclude(pk=actor.pk).exclude(pk__in=list(skip_ids))
    notified = []
    for user in candidates:
        if actor.pk in hidden_actor_ids(user) or not can_view(user) or not notifications_enabled(user, "mention"):
            continue
        Notification.objects.create(recipient=user, actor=actor, kind="mention", message=message, target_type=target_type, target_id=str(target_id))
        notified.append(user)
    return notified


def notify(*, recipient, actor, kind, message, target_type="", target_id=""):
    """Create a notification unless the recipient is the actor or has hidden the actor."""
    from .models import Notification

    if recipient is None or (actor is not None and recipient.pk == actor.pk) or not notifications_enabled(recipient, kind):
        return None
    if actor is not None and actor_is_hidden(recipient, actor.pk):
        return None
    return Notification.objects.create(recipient=recipient, actor=actor, kind=kind, message=message, target_type=target_type, target_id=str(target_id))


def notify_once(*, recipient, actor, kind, message, target_type="", target_id=""):
    """Create one activity notification per actor and target, respecting privacy preferences."""
    from .models import Notification

    if recipient is None or (actor is not None and recipient.pk == actor.pk) or not notifications_enabled(recipient, kind):
        return None
    if actor is not None and actor_is_hidden(recipient, actor.pk):
        return None
    notification, _ = Notification.objects.get_or_create(
        recipient=recipient, actor=actor, kind=kind,
        target_type=target_type, target_id=str(target_id),
        defaults={"message": message},
    )
    return notification
