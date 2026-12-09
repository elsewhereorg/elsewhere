from django.conf import settings
from django.db import models
from apps.core.uploads import RandomUploadPath
from django.utils.text import slugify

class Post(models.Model):
    class Visibility(models.TextChoices):
        PUBLIC = "public", "Public"
        FOLLOWERS = "followers", "Followers"
        PRIVATE = "private", "Private"
    author = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="posts")
    body = models.TextField(max_length=5000, blank=True)
    visibility = models.CharField(max_length=12, choices=Visibility.choices, default=Visibility.PUBLIC)
    world = models.ForeignKey("communities.World", null=True, blank=True, on_delete=models.SET_NULL, related_name="posts")
    reply_to = models.ForeignKey("self", null=True, blank=True, on_delete=models.CASCADE, related_name="replies")
    # A repost with an empty body is a plain repost; with a body it is a quote post.
    repost_of = models.ForeignKey("self", null=True, blank=True, on_delete=models.CASCADE, related_name="reposts")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    class Meta:
        ordering = ["-created_at"]
        constraints = [
            # One plain repost per user per post; quote posts are unlimited.
            models.UniqueConstraint(fields=["author", "repost_of"], condition=models.Q(body=""), name="unique_plain_repost"),
        ]

class PostReaction(models.Model):
    post = models.ForeignKey(Post, on_delete=models.CASCADE, related_name="reactions")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    kind = models.CharField(max_length=24, default="like")
    created_at = models.DateTimeField(auto_now_add=True)
    class Meta:
        constraints = [models.UniqueConstraint(fields=["post", "user", "kind"], name="unique_post_reaction")]

class PostBookmark(models.Model):
    post = models.ForeignKey(Post, on_delete=models.CASCADE, related_name="bookmarks")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    created_at = models.DateTimeField(auto_now_add=True)
    class Meta:
        constraints = [models.UniqueConstraint(fields=["post", "user"], name="unique_post_bookmark")]

class Moment(models.Model):
    class Visibility(models.TextChoices):
        PUBLIC = "public", "Public"
        FOLLOWERS = "followers", "Followers"
        PRIVATE = "private", "Private"
    author = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="moments")
    caption = models.CharField(max_length=500, blank=True)
    media = models.FileField(upload_to=RandomUploadPath("moments"), blank=True)
    media_type = models.CharField(max_length=12, choices=[("image", "Image"), ("video", "Video")], default="image")
    alt_text = models.CharField(max_length=250, blank=True)
    visibility = models.CharField(max_length=12, choices=Visibility.choices, default=Visibility.PUBLIC)
    kind = models.CharField(max_length=8, choices=[("post", "Post"), ("story", "Story")], default="post")
    story = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        indexes = [models.Index(fields=["kind", "-created_at"]), models.Index(fields=["author", "kind", "-created_at"])]


class MomentLike(models.Model):
    moment = models.ForeignKey(Moment, on_delete=models.CASCADE, related_name="likes")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="moment_likes")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["moment", "user"], name="unique_moment_like")]


class MomentComment(models.Model):
    moment = models.ForeignKey(Moment, on_delete=models.CASCADE, related_name="comments")
    author = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="moment_comments")
    body = models.CharField(max_length=1000)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["created_at", "pk"]


class MomentView(models.Model):
    moment = models.ForeignKey(Moment, on_delete=models.CASCADE, related_name="views")
    viewer = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="moment_views")
    viewed_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["moment", "viewer"], name="unique_moment_view")]


class RecommendationControl(models.Model):
    class Kind(models.TextChoices):
        NOT_INTERESTED = "not_interested", "Not interested"
        HIDE_AUTHOR = "hide_author", "Hide author"
        MUTE_TOPIC = "mute_topic", "Mute topic"

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="recommendation_controls")
    kind = models.CharField(max_length=24, choices=Kind.choices)
    post = models.ForeignKey(Post, null=True, blank=True, on_delete=models.CASCADE, related_name="recommendation_controls")
    moment = models.ForeignKey(Moment, null=True, blank=True, on_delete=models.CASCADE, related_name="recommendation_controls")
    target_author = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.CASCADE, related_name="hidden_from_recommendations")
    topic = models.CharField(max_length=60, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        constraints = [
            models.UniqueConstraint(fields=["user", "post", "kind"], condition=models.Q(post__isnull=False), name="unique_post_recommendation_control"),
            models.UniqueConstraint(fields=["user", "moment", "kind"], condition=models.Q(moment__isnull=False), name="unique_moment_recommendation_control"),
            models.UniqueConstraint(fields=["user", "target_author", "kind"], condition=models.Q(target_author__isnull=False), name="unique_author_recommendation_control"),
            models.UniqueConstraint(fields=["user", "topic", "kind"], condition=~models.Q(topic=""), name="unique_topic_recommendation_control"),
        ]


class BlogArticle(models.Model):
    class Status(models.TextChoices):
        DRAFT = "draft", "Draft"
        SCHEDULED = "scheduled", "Scheduled"
        PUBLISHED = "published", "Published"
    author = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="articles")
    blog = models.ForeignKey("BlogProfile", null=True, blank=True, on_delete=models.SET_NULL, related_name="articles")
    title = models.CharField(max_length=180)
    slug = models.SlugField(max_length=200)
    excerpt = models.CharField(max_length=300, blank=True)
    body = models.TextField()
    custom_css = models.TextField(max_length=30000, blank=True)
    custom_html = models.TextField(max_length=30000, blank=True)
    cover = models.ImageField(upload_to=RandomUploadPath("blog-covers"), blank=True)
    tags = models.JSONField(default=list, blank=True)
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.DRAFT)
    scheduled_at = models.DateTimeField(null=True, blank=True)
    comments_enabled = models.BooleanField(default=True)
    published_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    class Meta:
        ordering = ["-published_at", "-created_at"]
        constraints = [models.UniqueConstraint(fields=["author", "slug"], name="unique_article_slug_per_author")]
    def save(self, *args, **kwargs):
        if not self.slug:
            base = slugify(self.title)[:180] or "article"
            candidate = base
            suffix = 2
            while BlogArticle.objects.filter(author=self.author, slug=candidate).exclude(pk=self.pk).exists():
                candidate = f"{base[:180 - len(str(suffix)) - 1]}-{suffix}"
                suffix += 1
            self.slug = candidate
        super().save(*args, **kwargs)


class BlogProfile(models.Model):
    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="blog_profiles")
    slug = models.SlugField(max_length=180, blank=True)
    title = models.CharField(max_length=120)
    description = models.TextField(max_length=1000, blank=True)
    accent = models.CharField(max_length=24, default="graphite", choices=[("graphite", "Graphite"), ("stone", "Stone"), ("olive", "Olive"), ("clay", "Clay")])
    cover = models.ImageField(upload_to=RandomUploadPath("blog-profile-covers"), blank=True)
    custom_css = models.TextField(max_length=30000, blank=True)
    custom_html = models.TextField(max_length=30000, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-updated_at", "-pk"]
        constraints = [models.UniqueConstraint(fields=["owner", "slug"], name="unique_blog_slug_per_owner")]

    def save(self, *args, **kwargs):
        if not self.slug:
            base = slugify(self.title)[:160] or "blog"
            candidate = base
            suffix = 2
            while BlogProfile.objects.filter(owner=self.owner, slug=candidate).exclude(pk=self.pk).exists():
                candidate = f"{base[:160 - len(str(suffix)) - 1]}-{suffix}"
                suffix += 1
            self.slug = candidate
        super().save(*args, **kwargs)


class ArticleComment(models.Model):
    article = models.ForeignKey(BlogArticle, on_delete=models.CASCADE, related_name="comments")
    author = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="article_comments")
    parent = models.ForeignKey("self", null=True, blank=True, on_delete=models.CASCADE, related_name="children")
    body = models.TextField(max_length=3000)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["created_at", "pk"]
        indexes = [models.Index(fields=["article", "created_at"])]
