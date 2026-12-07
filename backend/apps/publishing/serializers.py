from rest_framework import serializers
from django.contrib.auth import get_user_model
from .models import ArticleComment, Post, Moment, MomentComment, BlogArticle, BlogProfile
from apps.accounts.serializers import UserSerializer
from apps.core.customization import validate_custom_css, validate_custom_html
from .story_design import validate_story_design

User = get_user_model()


def validate_image_upload(value, *, max_size, error_message):
    signatures = {
        "image/jpeg": lambda header: header.startswith(b"\xff\xd8\xff"),
        "image/png": lambda header: header.startswith(b"\x89PNG\r\n\x1a\n"),
        "image/webp": lambda header: len(header) >= 12 and header[:4] == b"RIFF" and header[8:12] == b"WEBP",
    }
    content_type = getattr(value, "content_type", "") or ""
    if content_type not in signatures or value.size > max_size:
        raise serializers.ValidationError(error_message)
    try:
        value.seek(0)
        header = value.read(12)
        if not signatures[content_type](header):
            raise serializers.ValidationError(error_message)
    except (OSError, ValueError):
        raise serializers.ValidationError(error_message) from None
    finally:
        value.seek(0)
    return value

def viewer_hidden_author_ids(request):
    """Authors the viewer must not see (blocked either way, or muted), cached on the request."""
    cached = getattr(request, "_hidden_author_ids", None)
    if cached is not None:
        return cached
    hidden = set()
    user = getattr(request, "user", None)
    if user is not None and user.is_authenticated:
        from apps.core.notifications import hidden_actor_ids
        hidden = hidden_actor_ids(user)
    request._hidden_author_ids = hidden
    return hidden


def post_is_shareable(post):
    """Only public posts outside private Worlds can be reposted, quoted, or shown inside someone else's repost."""
    return post.visibility == Post.Visibility.PUBLIC and (post.world_id is None or post.world.visibility == "public")


class PostSerializer(serializers.ModelSerializer):
    author = UserSerializer(read_only=True)
    like_count = serializers.SerializerMethodField()
    reply_count = serializers.SerializerMethodField()
    repost_count = serializers.SerializerMethodField()
    liked = serializers.SerializerMethodField()
    bookmarked = serializers.SerializerMethodField()
    reposted = serializers.SerializerMethodField()
    repost_of = serializers.PrimaryKeyRelatedField(queryset=Post.objects.all(), required=False, allow_null=True)
    reposted_post = serializers.SerializerMethodField()

    def get_like_count(self, obj) -> int:
        return obj.reactions.filter(kind="like").count()

    def get_reply_count(self, obj) -> int:
        return obj.replies.filter(visibility=Post.Visibility.PUBLIC).count()

    def get_repost_count(self, obj) -> int:
        return obj.reposts.count()

    def get_liked(self, obj) -> bool:
        user = self.context["request"].user
        return user.is_authenticated and obj.reactions.filter(user=user, kind="like").exists()

    def get_bookmarked(self, obj) -> bool:
        user = self.context["request"].user
        return user.is_authenticated and obj.bookmarks.filter(user=user).exists()

    def get_reposted(self, obj) -> bool:
        user = self.context["request"].user
        return user.is_authenticated and obj.reposts.filter(author=user, body="").exists()

    def get_reposted_post(self, obj) -> dict | None:
        """The post this one reposts or quotes, one level deep. Unavailable when its author is hidden or it stopped being public."""
        if not obj.repost_of_id or self.context.get("nested"):
            return None
        original = obj.repost_of
        if original.author_id in viewer_hidden_author_ids(self.context["request"]) or not post_is_shareable(original) or not original.author.is_active:
            return {"id": original.pk, "unavailable": True}
        return PostSerializer(original, context={**self.context, "nested": True}).data

    def validate_body(self, value):
        return value.strip() if isinstance(value, str) else value

    def validate(self, attrs):
        body = attrs.get("body", getattr(self.instance, "body", ""))
        repost_of = attrs.get("repost_of", getattr(self.instance, "repost_of", None))
        if not body and repost_of is None:
            raise serializers.ValidationError({"body": "Write something to post."})
        if self.instance is not None and "repost_of" in attrs and attrs["repost_of"] != self.instance.repost_of:
            raise serializers.ValidationError({"repost_of": "A repost cannot be changed to point at another post."})
        if self.instance is not None and self.instance.repost_of_id and not self.instance.body and body:
            raise serializers.ValidationError({"body": "A plain repost cannot be edited into a quote. Quote the post instead."})
        if repost_of is not None and attrs.get("reply_to"):
            raise serializers.ValidationError({"repost_of": "A reply cannot also be a repost."})
        return attrs

    class Meta:
        model = Post
        fields = ["id", "author", "body", "visibility", "world", "reply_to", "repost_of", "reposted_post", "like_count", "reply_count", "repost_count", "liked", "bookmarked", "reposted", "created_at", "updated_at"]
        read_only_fields = ["id", "author", "published_at", "created_at", "updated_at"]

class MomentAuthorSerializer(serializers.ModelSerializer):
    """Only what a viewer needs to render a byline."""
    class Meta:
        model = User
        fields = ["id", "handle", "display_name", "avatar"]


class MomentCommentSerializer(serializers.ModelSerializer):
    author = MomentAuthorSerializer(read_only=True)

    class Meta:
        model = MomentComment
        fields = ["id", "author", "body", "created_at"]
        read_only_fields = ["id", "author", "created_at"]

    def validate_body(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Write a comment first.")
        return value


class ArticleCommentSerializer(serializers.ModelSerializer):
    author = MomentAuthorSerializer(read_only=True)
    parent = serializers.PrimaryKeyRelatedField(queryset=ArticleComment.objects.all(), required=False, allow_null=True)
    can_delete = serializers.SerializerMethodField()

    class Meta:
        model = ArticleComment
        fields = ["id", "author", "parent", "body", "can_delete", "created_at", "updated_at"]
        read_only_fields = ["id", "author", "created_at", "updated_at"]

    def get_can_delete(self, obj) -> bool:
        user = self.context["request"].user
        return user.is_authenticated and (obj.author_id == user.id or obj.article.author_id == user.id or user.is_staff)

    def validate_body(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Write a comment first.")
        return value

    def validate_parent(self, value):
        article = self.context.get("article")
        if value is not None and article is not None and value.article_id != article.pk:
            raise serializers.ValidationError("Reply to a comment on this article.")
        return value


class MomentSerializer(serializers.ModelSerializer):
    author = MomentAuthorSerializer(read_only=True)
    like_count = serializers.IntegerField(read_only=True, default=0)
    comment_count = serializers.IntegerField(read_only=True, default=0)
    view_count = serializers.SerializerMethodField()
    liked = serializers.BooleanField(read_only=True, default=False)
    viewed = serializers.BooleanField(read_only=True, default=False)

    class Meta:
        model = Moment
        fields = ["id", "author", "kind", "story", "caption", "media", "media_type", "alt_text", "visibility", "like_count", "comment_count", "view_count", "liked", "viewed", "created_at", "expires_at"]
        read_only_fields = ["id", "author", "media_type", "created_at", "expires_at"]

    def get_view_count(self, obj) -> int | None:
        request = self.context.get("request")
        if obj.kind != "story" or not request or request.user.id != obj.author_id:
            return None
        return obj.views.count()

    def validate_kind(self, value):
        if self.instance and value != self.instance.kind:
            raise serializers.ValidationError("A Story cannot be turned into a Post, or the other way round.")
        return value

    def validate_story(self, value):
        return validate_story_design(value)

    def validate(self, attrs):
        media = attrs.get("media")
        kind = attrs.get("kind", self.instance.kind if self.instance else "post")
        design = attrs.get("story", self.instance.story if self.instance else {})
        if kind != "story":
            attrs["story"] = {}
        elif not self.instance and not media and not (design.get("background") and design.get("layers")):
            raise serializers.ValidationError({"media": "Choose a photo or video, or design a text Story with a background and something on it."})
        if not self.instance and not media and kind == "post":
            raise serializers.ValidationError({"media": "Choose a photo or video."})
        if media:
            content_type = getattr(media, "content_type", "") or ""
            image_types = {"image/jpeg", "image/png", "image/gif", "image/webp"}
            video_types = {"video/mp4", "video/webm", "video/quicktime"}
            from apps.core.uploads import validate_upload
            validate_upload(media, image_types | video_types, "Use a JPEG, PNG, GIF, WebP, MP4, WebM or QuickTime file.", field="media")
            is_video = content_type in video_types
            if media.size > (100 if is_video else 15) * 1024 * 1024:
                raise serializers.ValidationError({"media": "Videos must be at most 100 MB and images at most 15 MB."})
            attrs["media_type"] = "video" if is_video else "image"
        return attrs

class BlogArticleSerializer(serializers.ModelSerializer):
    author = UserSerializer(read_only=True)
    blog = serializers.PrimaryKeyRelatedField(queryset=BlogProfile.objects.all(), required=False, allow_null=True)
    slug = serializers.SlugField(required=False, allow_blank=True)
    comment_count = serializers.SerializerMethodField()

    def get_comment_count(self, obj) -> int:
        request = self.context.get("request")
        hidden = viewer_hidden_author_ids(request) if request is not None else set()
        return obj.comments.exclude(author_id__in=hidden).count()

    class Meta:
        model = BlogArticle
        fields = ["id", "author", "blog", "title", "slug", "excerpt", "body", "custom_css", "custom_html", "cover", "tags", "status", "scheduled_at", "comments_enabled", "comment_count", "published_at", "created_at", "updated_at"]
        read_only_fields = ["id", "author", "published_at", "created_at", "updated_at"]

    def validate_custom_css(self, value):
        return validate_custom_css(value)

    def validate_custom_html(self, value):
        return validate_custom_html(value)

    def validate(self, attrs):
        blog = attrs.get("blog", getattr(self.instance, "blog", None))
        request = self.context.get("request")
        slug = attrs.get("slug")
        if slug:
            author = getattr(self.instance, "author", None) or (request.user if request else None)
            taken = BlogArticle.objects.filter(author=author, slug=slug)
            if self.instance:
                taken = taken.exclude(pk=self.instance.pk)
            if taken.exists():
                raise serializers.ValidationError({"slug": "You already have an article with this address."})
        if blog and request and blog.owner_id != request.user.id:
            raise serializers.ValidationError({"blog": "Choose one of your own blogs."})
        status_value = attrs.get("status", getattr(self.instance, "status", BlogArticle.Status.DRAFT))
        scheduled_at = attrs.get("scheduled_at", getattr(self.instance, "scheduled_at", None))
        if status_value == BlogArticle.Status.SCHEDULED:
            if not scheduled_at:
                raise serializers.ValidationError({"scheduled_at": "Choose a publication date and time."})
            from django.utils import timezone
            if scheduled_at <= timezone.now():
                raise serializers.ValidationError({"scheduled_at": "Choose a time in the future."})
        else:
            attrs["scheduled_at"] = None
        return attrs

    def validate_cover(self, value):
        if not value:
            return value
        return validate_image_upload(value, max_size=5 * 1024 * 1024, error_message="Use a valid JPEG, PNG or WebP cover image up to 5 MB.")


class BlogProfileSerializer(serializers.ModelSerializer):
    slug = serializers.SlugField(read_only=True)
    class Meta:
        model = BlogProfile
        fields = ["id", "slug", "title", "description", "accent", "cover", "custom_css", "custom_html", "updated_at"]
        read_only_fields = ["id", "slug", "updated_at"]

    def validate_accent(self, value):
        if value not in {"graphite", "stone", "olive", "clay"}:
            raise serializers.ValidationError("Choose a supported blog palette.")
        return value

    def validate_custom_css(self, value):
        return validate_custom_css(value)

    def validate_custom_html(self, value):
        return validate_custom_html(value)

    def validate_cover(self, value):
        if not value:
            return value
        return validate_image_upload(value, max_size=5 * 1024 * 1024, error_message="Use a valid JPEG, PNG or WebP cover image up to 5 MB.")
