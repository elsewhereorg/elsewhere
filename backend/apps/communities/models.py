from django.conf import settings
from django.db import models
from apps.core.uploads import RandomUploadPath
from django.utils.text import slugify

class World(models.Model):
    class Visibility(models.TextChoices):
        PUBLIC = "public", "Public"
        PRIVATE = "private", "Private"
        UNLISTED = "unlisted", "Unlisted"
    name = models.CharField(max_length=100)
    slug = models.SlugField(max_length=120, unique=True)
    description = models.TextField(max_length=500)
    category = models.CharField(max_length=60, blank=True)
    rules = models.TextField(max_length=5000, blank=True)
    accent = models.CharField(max_length=24, default="graphite", choices=[("graphite", "Graphite"), ("stone", "Stone"), ("olive", "Olive"), ("clay", "Clay")])
    cover = models.ImageField(upload_to=RandomUploadPath("community-covers"), blank=True)
    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="owned_worlds")
    visibility = models.CharField(max_length=12, choices=Visibility.choices, default=Visibility.PUBLIC)
    created_at = models.DateTimeField(auto_now_add=True)
    class Meta:
        ordering = ["name"]
    def save(self, *args, **kwargs):
        if not self.slug:
            base = slugify(self.name)[:110] or "world"
            candidate = base
            suffix = 2
            while World.objects.filter(slug=candidate).exclude(pk=self.pk).exists():
                candidate = f"{base[:110 - len(str(suffix)) - 1]}-{suffix}"
                suffix += 1
            self.slug = candidate
        super().save(*args, **kwargs)
    def __str__(self):
        return self.name

class Membership(models.Model):
    class Role(models.TextChoices):
        OWNER = "owner", "Owner"
        MODERATOR = "moderator", "Moderator"
        MEMBER = "member", "Member"
    world = models.ForeignKey(World, on_delete=models.CASCADE, related_name="memberships")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="world_memberships")
    role = models.CharField(max_length=12, choices=Role.choices, default=Role.MEMBER)
    joined_at = models.DateTimeField(auto_now_add=True)
    class Meta:
        constraints = [models.UniqueConstraint(fields=["world", "user"], name="unique_world_membership")]

class Channel(models.Model):
    world = models.ForeignKey(World, on_delete=models.CASCADE, related_name="channels")
    name = models.SlugField(max_length=60)
    description = models.CharField(max_length=180, blank=True)
    is_announcement = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    class Meta:
        constraints = [models.UniqueConstraint(fields=["world", "name"], name="unique_channel_per_world")]

class Discussion(models.Model):
    world = models.ForeignKey(World, on_delete=models.CASCADE, related_name="discussions")
    channel = models.ForeignKey(Channel, null=True, blank=True, on_delete=models.SET_NULL, related_name="discussions")
    author = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="discussions")
    title = models.CharField(max_length=180)
    body = models.TextField()
    is_pinned = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    class Meta:
        ordering = ["-is_pinned", "-created_at"]

class DiscussionReply(models.Model):
    discussion = models.ForeignKey(Discussion, on_delete=models.CASCADE, related_name="replies")
    author = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    parent = models.ForeignKey("self", null=True, blank=True, on_delete=models.CASCADE, related_name="children")
    body = models.TextField()
    created_at = models.DateTimeField(auto_now_add=True)

class DiscussionVote(models.Model):
    discussion = models.ForeignKey(Discussion, on_delete=models.CASCADE, related_name="votes")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    value = models.SmallIntegerField(choices=[(-1, "Downvote"), (1, "Upvote")])
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    class Meta:
        constraints = [models.UniqueConstraint(fields=["discussion", "user"], name="unique_discussion_vote")]

class Question(models.Model):
    author = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="questions")
    world = models.ForeignKey(World, null=True, blank=True, on_delete=models.SET_NULL, related_name="questions")
    title = models.CharField(max_length=180)
    body = models.TextField(blank=True)
    topics = models.JSONField(default=list, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    class Meta:
        ordering = ["-created_at"]

class Answer(models.Model):
    question = models.ForeignKey(Question, on_delete=models.CASCADE, related_name="answers")
    author = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    body = models.TextField()
    is_accepted = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

class AnswerVote(models.Model):
    answer = models.ForeignKey(Answer, on_delete=models.CASCADE, related_name="votes")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    value = models.SmallIntegerField(choices=[(-1, "Downvote"), (1, "Upvote")])
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    class Meta:
        constraints = [models.UniqueConstraint(fields=["answer", "user"], name="unique_answer_vote")]


class WorldEvent(models.Model):
    world = models.ForeignKey(World, on_delete=models.CASCADE, related_name="events")
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="created_world_events")
    title = models.CharField(max_length=140)
    description = models.TextField(max_length=3000, blank=True)
    location = models.CharField(max_length=200, blank=True)
    starts_at = models.DateTimeField()
    ends_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["starts_at", "pk"]


class EventRSVP(models.Model):
    class Response(models.TextChoices):
        GOING = "going", "Going"
        INTERESTED = "interested", "Interested"
    event = models.ForeignKey(WorldEvent, on_delete=models.CASCADE, related_name="rsvps")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="event_rsvps")
    response = models.CharField(max_length=12, choices=Response.choices, default=Response.GOING)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["event", "user"], name="unique_event_rsvp")]


class Announcement(models.Model):
    world = models.ForeignKey(World, on_delete=models.CASCADE, related_name="announcements")
    author = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="world_announcements")
    title = models.CharField(max_length=140)
    body = models.TextField(max_length=5000)
    is_pinned = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-is_pinned", "-created_at"]
