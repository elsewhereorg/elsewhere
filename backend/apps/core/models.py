from django.conf import settings
from django.db import models
from apps.core.uploads import RandomUploadPath


def default_studio_sections():
    return ["about", "writing", "posts"]


def default_studio_elements():
    return []

class InstanceSettings(models.Model):
    name = models.CharField(max_length=100, default="The Commons")
    description = models.TextField(blank=True)
    external_api_enabled = models.BooleanField(default=True)
    api_docs_public = models.BooleanField(default=False)
    third_party_registration_enabled = models.BooleanField(default=False)
    default_rate_limit = models.PositiveIntegerField(default=120)
    maintenance_mode = models.BooleanField(default=False)
    require_email_verification = models.BooleanField(default=False)
    updated_at = models.DateTimeField(auto_now=True)

    @classmethod
    def current(cls):
        from django.conf import settings
        instance, _ = cls.objects.get_or_create(pk=1, defaults={
            "name": settings.INSTANCE_NAME,
            "external_api_enabled": settings.EXTERNAL_API_ENABLED,
            "api_docs_public": settings.API_DOCS_PUBLIC,
            "third_party_registration_enabled": settings.THIRD_PARTY_REGISTRATION_ENABLED,
            "require_email_verification": getattr(settings, "REQUIRE_EMAIL_VERIFICATION", False),
        })
        return instance

class AuditEvent(models.Model):
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL)
    action = models.CharField(max_length=100)
    target_type = models.CharField(max_length=80, blank=True)
    target_id = models.CharField(max_length=80, blank=True)
    metadata = models.JSONField(default=dict, blank=True)
    ip_address = models.GenericIPAddressField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    class Meta:
        ordering = ["-created_at"]


class Notification(models.Model):
    recipient = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="notifications")
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="triggered_notifications")
    kind = models.CharField(max_length=40)
    message = models.CharField(max_length=240)
    target_type = models.CharField(max_length=40, blank=True)
    target_id = models.CharField(max_length=80, blank=True)
    read_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [models.Index(fields=["recipient", "read_at", "-created_at"])]

class PushDevice(models.Model):
    """An Expo push token registered by a signed-in mobile client."""
    class Platform(models.TextChoices):
        IOS = "ios", "iOS"
        ANDROID = "android", "Android"
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="push_devices")
    token = models.CharField(max_length=255, unique=True)
    platform = models.CharField(max_length=10, choices=Platform.choices)
    # SHA-256 of a random secret the app generates once per install. Moving a token to another account needs the same secret.
    install_secret_hash = models.CharField(max_length=64)
    created_at = models.DateTimeField(auto_now_add=True)
    last_seen_at = models.DateTimeField(auto_now=True)
    disabled_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [models.Index(fields=["user", "disabled_at"])]

class StudioSite(models.Model):
    class Visibility(models.TextChoices):
        PUBLIC = "public", "Public"
        PRIVATE = "private", "Private"
    owner = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="studio_site")
    title = models.CharField(max_length=120, default="Untitled site")
    subtitle = models.CharField(max_length=180, blank=True)
    show_hero = models.BooleanField(default=True)
    about = models.TextField(max_length=3000, blank=True)
    custom_css = models.TextField(max_length=30000, blank=True)
    custom_html = models.TextField(max_length=30000, blank=True)
    design = models.JSONField(default=dict, blank=True)
    # How the public profile is drawn: the page builder, a free-form canvas, or the owner's own HTML/CSS.
    mode = models.CharField(max_length=10, choices=[("standard", "Page builder"), ("canvas", "Canvas"), ("code", "Code")], default="standard")
    canvas = models.JSONField(default=dict, blank=True)
    accent = models.CharField(max_length=24, default="graphite")
    sections = models.JSONField(default=default_studio_sections)
    elements = models.JSONField(default=default_studio_elements, blank=True)
    links = models.JSONField(default=list, blank=True)
    visibility = models.CharField(max_length=12, choices=Visibility.choices, default=Visibility.PUBLIC)
    updated_at = models.DateTimeField(auto_now=True)


class StudioPage(models.Model):
    class Status(models.TextChoices):
        DRAFT = "draft", "Draft"
        PUBLISHED = "published", "Published"
        ARCHIVED = "archived", "Archived"

    class Visibility(models.TextChoices):
        PRIVATE = "private", "Private"
        UNLISTED = "unlisted", "Unlisted"
        PUBLIC = "public", "Public"

    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="studio_pages")
    title = models.CharField(max_length=160)
    slug = models.SlugField(max_length=180)
    description = models.CharField(max_length=300, blank=True)
    content = models.JSONField(default=list, blank=True)
    custom_css = models.TextField(max_length=30000, blank=True)
    custom_html = models.TextField(max_length=30000, blank=True)
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.DRAFT)
    visibility = models.CharField(max_length=12, choices=Visibility.choices, default=Visibility.PRIVATE)
    published_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-updated_at", "-pk"]
        constraints = [models.UniqueConstraint(fields=["owner", "slug"], name="unique_studio_page_slug_per_owner")]

    def save(self, *args, **kwargs):
        from django.utils.text import slugify
        if not self.slug:
            base = slugify(self.title)[:160] or "page"
            candidate = base
            suffix = 2
            while StudioPage.objects.filter(owner=self.owner, slug=candidate).exclude(pk=self.pk).exists():
                candidate = f"{base[:160 - len(str(suffix)) - 1]}-{suffix}"
                suffix += 1
            self.slug = candidate
        super().save(*args, **kwargs)


class StudioAsset(models.Model):
    class MediaType(models.TextChoices):
        IMAGE = "image", "Image"
        VIDEO = "video", "Video"
        AUDIO = "audio", "Audio"
        DOCUMENT = "document", "Document"

    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="studio_assets")
    name = models.CharField(max_length=180)
    file = models.FileField(upload_to=RandomUploadPath("studio-assets"))
    media_type = models.CharField(max_length=12, choices=MediaType.choices)
    alt_text = models.CharField(max_length=250, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at", "-pk"]
