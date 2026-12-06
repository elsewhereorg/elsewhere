from django.conf import settings
from django.db import models

class RemoteInstance(models.Model):
    domain = models.CharField(max_length=255, unique=True)
    software = models.CharField(max_length=80, blank=True)
    software_version = models.CharField(max_length=40, blank=True)
    public_key = models.TextField(blank=True)
    is_blocked = models.BooleanField(default=False)
    last_seen_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

class Follow(models.Model):
    follower = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="following")
    following = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="followers")
    accepted = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    class Meta:
        constraints = [models.UniqueConstraint(fields=["follower", "following"], name="unique_follow_relationship")]

class Activity(models.Model):
    activity_id = models.URLField(max_length=500, unique=True)
    activity_type = models.CharField(max_length=80)
    actor_uri = models.URLField(max_length=500)
    payload = models.JSONField()
    direction = models.CharField(max_length=8, choices=[("in", "Inbound"), ("out", "Outbound")])
    received_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-received_at"]

class Delivery(models.Model):
    activity = models.ForeignKey(Activity, on_delete=models.CASCADE, related_name="deliveries")
    inbox_url = models.URLField(max_length=500)
    attempts = models.PositiveIntegerField(default=0)
    next_attempt_at = models.DateTimeField(null=True, blank=True)
    delivered_at = models.DateTimeField(null=True, blank=True)
    last_error = models.CharField(max_length=500, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["activity", "inbox_url"], name="unique_activity_inbox_delivery")]
        indexes = [models.Index(fields=["delivered_at", "next_attempt_at"])]

class RemoteFollow(models.Model):
    actor_uri = models.URLField(max_length=500)
    target = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="remote_followers")
    follow_activity_id = models.URLField(max_length=500, unique=True)
    accepted = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["actor_uri", "target"], name="unique_remote_follow_target")]
