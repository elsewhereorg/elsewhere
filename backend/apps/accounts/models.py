from django.contrib.auth.models import AbstractUser
from django.db import models
from apps.core.uploads import RandomUploadPath
from django.conf import settings

class PasswordResetRequest(models.Model):
    class Status(models.TextChoices):
        PENDING = "pending", "Pending"
        APPROVED = "approved", "Approved"
        REJECTED = "rejected", "Rejected"
        COMPLETED = "completed", "Completed"

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="password_reset_requests")
    delivery_token_hash = models.CharField(max_length=64, blank=True)
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.PENDING)
    reviewed_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="reviewed_password_resets")
    created_at = models.DateTimeField(auto_now_add=True)
    reviewed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]
        constraints = [models.UniqueConstraint(fields=["user"], condition=models.Q(status="pending"), name="unique_pending_password_reset_per_user")]

class User(AbstractUser):
    email = models.EmailField(unique=True)
    handle = models.SlugField(max_length=30, unique=True)
    display_name = models.CharField(max_length=80, blank=True)
    bio = models.CharField(max_length=280, blank=True)
    avatar = models.FileField(upload_to=RandomUploadPath("avatars"), blank=True)
    cover = models.FileField(upload_to=RandomUploadPath("profile-covers"), blank=True)
    website = models.URLField(blank=True)
    is_discoverable = models.BooleanField(default=True)
    animations_enabled = models.BooleanField(default=True)
    notification_preferences = models.JSONField(default=dict, blank=True)
    onboarding_completed = models.BooleanField(default=False)
    email_verified = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    USERNAME_FIELD = "email"
    REQUIRED_FIELDS = ["username", "handle"]

    def __str__(self):
        return f"@{self.handle}"
