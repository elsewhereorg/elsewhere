from rest_framework import serializers
from drf_spectacular.utils import extend_schema_field
from django.db.models import Q
from django.utils import timezone
from .customization import validate_canvas, validate_custom_css, validate_custom_html, validate_design
from .models import InstanceSettings, Notification, PushDevice, StudioAsset, StudioPage, StudioSite

class HealthSerializer(serializers.Serializer):
    status = serializers.CharField()
    instance = serializers.CharField()

class InstanceSettingsSerializer(serializers.ModelSerializer):
    class Meta:
        model = InstanceSettings
        fields = ["name", "description", "external_api_enabled", "api_docs_public", "third_party_registration_enabled", "default_rate_limit", "maintenance_mode", "require_email_verification", "updated_at"]
        read_only_fields = ["updated_at"]

class NotificationSerializer(serializers.ModelSerializer):
    actor = serializers.SerializerMethodField()
    class Meta:
        model = Notification
        fields = ["id", "kind", "message", "actor", "target_type", "target_id", "read_at", "created_at"]
        read_only_fields = fields
    def get_actor(self, obj) -> dict[str, int | str | None] | None:
        if not obj.actor_id:
            return None
        return {"id": obj.actor_id, "handle": obj.actor.handle, "display_name": obj.actor.display_name, "avatar": obj.actor.avatar.url if obj.actor.avatar else None}

class StudioSiteSerializer(serializers.ModelSerializer):
    owner = serializers.SerializerMethodField()
    articles = serializers.SerializerMethodField()
    posts = serializers.SerializerMethodField()
    moments = serializers.SerializerMethodField()

    class Meta:
        model = StudioSite
        fields = ["title", "subtitle", "show_hero", "about", "custom_css", "custom_html", "design", "mode", "canvas", "accent", "sections", "elements", "links", "visibility", "updated_at", "owner", "articles", "posts", "moments"]
        read_only_fields = ["updated_at", "owner", "articles", "posts", "moments"]

    @extend_schema_field(serializers.DictField(child=serializers.CharField(allow_null=True)))
    def get_owner(self, obj):
        owner = obj.owner
        request = self.context.get("request")
        avatar = request.build_absolute_uri(owner.avatar.url) if request and owner.avatar else (owner.avatar.url if owner.avatar else None)
        cover = request.build_absolute_uri(owner.cover.url) if request and owner.cover else (owner.cover.url if owner.cover else None)
        return {"handle": owner.handle, "display_name": owner.display_name, "bio": owner.bio, "avatar": avatar, "cover": cover, "website": owner.website}

    @extend_schema_field(serializers.ListField(child=serializers.DictField()))
    def get_articles(self, obj):
        from apps.publishing.models import BlogArticle
        queryset = BlogArticle.objects.filter(author=obj.owner, status=BlogArticle.Status.PUBLISHED).select_related("author", "blog").order_by("-published_at", "-created_at")[:8]
        return StudioArticleSerializer(queryset, many=True, context=self.context).data

    @extend_schema_field(serializers.ListField(child=serializers.DictField()))
    def get_posts(self, obj):
        from apps.publishing.models import Post
        queryset = Post.objects.filter(author=obj.owner, visibility=Post.Visibility.PUBLIC, world__isnull=True, reply_to__isnull=True).order_by("-created_at")[:8]
        return StudioPostSerializer(queryset, many=True, context=self.context).data

    @extend_schema_field(serializers.ListField(child=serializers.DictField()))
    def get_moments(self, obj):
        from apps.publishing.models import Moment
        queryset = Moment.objects.filter(author=obj.owner, kind="post", visibility=Moment.Visibility.PUBLIC).filter(Q(expires_at__isnull=True) | Q(expires_at__gt=timezone.now())).order_by("-created_at")[:8]
        return StudioMomentSerializer(queryset, many=True, context=self.context).data

    def validate_title(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Give your site a title.")
        return value

    def validate_accent(self, value):
        if value not in {"graphite", "stone", "olive", "clay"}:
            raise serializers.ValidationError("Choose a supported neutral theme.")
        return value

    def validate_sections(self, value):
        allowed = {"about", "writing", "posts", "moments", "links"}
        if not isinstance(value, list) or len(value) > len(allowed) or any(not isinstance(item, str) or item not in allowed for item in value) or len(value) != len(set(value)):
            raise serializers.ValidationError("Choose up to five supported sections without duplicates.")
        return value

    def validate_elements(self, value):
        from urllib.parse import urlparse
        import re
        if not isinstance(value, list) or len(value) > 40:
            raise serializers.ValidationError("A Page can contain up to 40 elements.")
        allowed_types = {"heading", "text", "button", "image", "divider", "spacer", "quote", "html"}
        cleaned = []
        seen_ids = set()
        for item in value:
            if not isinstance(item, dict) or set(item) - {"id", "type", "content", "url", "align", "size", "level", "alt"}:
                raise serializers.ValidationError("Each element contains unsupported properties.")
            element_id, kind = item.get("id"), item.get("type")
            if not isinstance(element_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,48}", element_id) or element_id in seen_ids:
                raise serializers.ValidationError("Every element needs a unique, valid ID.")
            if not isinstance(kind, str) or kind not in allowed_types:
                raise serializers.ValidationError("Choose a supported Page element.")
            content = item.get("content", "")
            if kind == "html":
                content = validate_custom_html(content)
            elif not isinstance(content, str) or len(content) > 3000:
                raise serializers.ValidationError("Element text must be 3,000 characters or fewer.")
            align = item.get("align", "left")
            size = item.get("size", "medium")
            if not isinstance(align, str) or align not in {"left", "center", "right"} or not isinstance(size, str) or size not in {"small", "medium", "large"}:
                raise serializers.ValidationError("Choose a supported element alignment and size.")
            result = {"id": element_id, "type": kind, "content": content, "align": align, "size": size}
            if kind == "heading":
                level = item.get("level", 2)
                if isinstance(level, bool) or not isinstance(level, int) or level not in {2, 3}:
                    raise serializers.ValidationError("Headings can use level 2 or 3.")
                result["level"] = level
            if kind in {"button", "image"}:
                url = item.get("url", "")
                try:
                    parsed = urlparse(url) if isinstance(url, str) else None
                    valid_url = not url or bool(parsed and parsed.scheme in {"https", "http"} and parsed.netloc)
                except ValueError:
                    valid_url = False
                if not isinstance(url, str) or len(url) > 1000 or not valid_url:
                    raise serializers.ValidationError("Buttons and images need a valid http or https URL.")
                result["url"] = url
            if kind == "image":
                alt = item.get("alt", "")
                if not isinstance(alt, str) or len(alt) > 250:
                    raise serializers.ValidationError("Image descriptions must be 250 characters or fewer.")
                result["alt"] = alt
            seen_ids.add(element_id)
            cleaned.append(result)
        return cleaned

    def validate_links(self, value):
        from urllib.parse import urlparse
        if not isinstance(value, list) or len(value) > 12:
            raise serializers.ValidationError("Add up to 12 links.")
        cleaned = []
        for item in value:
            if not isinstance(item, dict) or set(item) - {"label", "url"}:
                raise serializers.ValidationError("Each link needs a label and URL.")
            label, url = item.get("label", ""), item.get("url", "")
            parsed = urlparse(url) if isinstance(url, str) else None
            if not isinstance(label, str) or not label.strip() or len(label.strip()) > 40:
                raise serializers.ValidationError("Link labels must be between 1 and 40 characters.")
            if not parsed or parsed.scheme not in {"https", "http"} or not parsed.netloc or len(url) > 500:
                raise serializers.ValidationError("Links must use a valid http or https URL.")
            cleaned.append({"label": label.strip(), "url": url})
        return cleaned

    def validate_custom_css(self, value):
        return validate_custom_css(value)

    def validate_custom_html(self, value):
        return validate_custom_html(value)

    def validate_canvas(self, value):
        return validate_canvas(value)

    def validate_design(self, value):
        return validate_design(value)

class StudioArticleSerializer(serializers.Serializer):
    title = serializers.CharField()
    slug = serializers.SlugField()
    excerpt = serializers.CharField(allow_blank=True)
    body = serializers.CharField()
    cover = serializers.SerializerMethodField()
    path = serializers.SerializerMethodField()
    published_at = serializers.DateTimeField(allow_null=True)

    def get_cover(self, obj):
        request = self.context.get("request")
        if not obj.cover:
            return None
        return request.build_absolute_uri(obj.cover.url) if request else obj.cover.url

    @extend_schema_field(serializers.CharField(allow_null=True))
    def get_path(self, obj):
        # Articles outside a blog have no page of their own to link to.
        if not obj.blog_id:
            return None
        return f"/blogs/@{obj.author.handle}/{obj.blog.slug}/{obj.slug}"


class StudioPostSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    body = serializers.CharField()
    created_at = serializers.DateTimeField()
    like_count = serializers.SerializerMethodField()
    reply_count = serializers.SerializerMethodField()

    def get_like_count(self, obj):
        return obj.reactions.filter(kind="like").count()

    def get_reply_count(self, obj):
        from apps.publishing.models import Post
        return obj.replies.filter(visibility=Post.Visibility.PUBLIC).count()


class StudioMomentSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    caption = serializers.CharField(allow_blank=True)
    media = serializers.SerializerMethodField()
    media_type = serializers.CharField()
    alt_text = serializers.CharField(allow_blank=True)

    def get_media(self, obj):
        request = self.context.get("request")
        if not obj.media:
            return None
        return request.build_absolute_uri(obj.media.url) if request else obj.media.url


class PublicStudioSiteSerializer(StudioSiteSerializer):

    class Meta:
        model = StudioSite
        fields = ["title", "subtitle", "show_hero", "about", "custom_css", "custom_html", "design", "mode", "canvas", "accent", "sections", "elements", "links", "owner", "articles", "posts", "moments", "updated_at"]


class StudioPageSerializer(serializers.ModelSerializer):
    slug = serializers.SlugField(required=False, allow_blank=True)
    class Meta:
        model = StudioPage
        fields = ["id", "title", "slug", "description", "content", "custom_css", "custom_html", "status", "visibility", "published_at", "created_at", "updated_at"]
        read_only_fields = ["id", "published_at", "created_at", "updated_at"]

    def validate_title(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Give this page a title.")
        return value

    def validate_slug(self, value):
        if not value:
            return ""
        from django.utils.text import slugify
        slug = slugify(value)
        if not slug:
            raise serializers.ValidationError("Use a URL-friendly page address.")
        qs = StudioPage.objects.filter(owner=self.context["request"].user, slug=slug)
        if self.instance:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError("You already have a page with this address.")
        return slug

    def validate_custom_css(self, value):
        return validate_custom_css(value)

    def validate_custom_html(self, value):
        return validate_custom_html(value)

    def validate_content(self, value):
        from urllib.parse import urlparse
        import re
        if not isinstance(value, list) or len(value) > 100:
            raise serializers.ValidationError("A page can contain up to 100 content blocks.")
        allowed = {"heading", "paragraph", "quote", "image", "button", "divider", "html"}
        cleaned, seen = [], set()
        for block in value:
            if not isinstance(block, dict) or set(block) - {"id", "type", "text", "url", "alt", "level"}:
                raise serializers.ValidationError("Each content block contains unsupported properties.")
            block_id, kind = block.get("id"), block.get("type")
            if not isinstance(block_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,48}", block_id) or block_id in seen:
                raise serializers.ValidationError("Every content block needs a unique, valid ID.")
            if not isinstance(kind, str) or kind not in allowed:
                raise serializers.ValidationError("Choose a supported content block.")
            text = block.get("text", "")
            if kind == "html":
                text = validate_custom_html(text)
            elif not isinstance(text, str) or len(text) > 10000:
                raise serializers.ValidationError("Block text must be 10,000 characters or fewer.")
            result = {"id": block_id, "type": kind, "text": text}
            if kind == "heading":
                level = block.get("level", 2)
                if isinstance(level, bool) or level not in (2, 3):
                    raise serializers.ValidationError("Headings can use level 2 or 3.")
                result["level"] = level
            if kind in {"image", "button"}:
                url = block.get("url", "")
                try:
                    parsed = urlparse(url) if isinstance(url, str) else None
                    valid_url = bool(parsed and parsed.scheme in {"http", "https"} and parsed.netloc)
                except ValueError:
                    valid_url = False
                if not isinstance(url, str) or len(url) > 1000 or not valid_url:
                    raise serializers.ValidationError("Images and buttons need a valid http or https URL.")
                result["url"] = url
            if kind == "image":
                alt = block.get("alt", "")
                if not isinstance(alt, str) or len(alt) > 250:
                    raise serializers.ValidationError("Image descriptions must be 250 characters or fewer.")
                result["alt"] = alt
            seen.add(block_id)
            cleaned.append(result)
        return cleaned


class StudioAssetSerializer(serializers.ModelSerializer):
    file = serializers.FileField(write_only=True)
    url = serializers.SerializerMethodField()
    size = serializers.SerializerMethodField()

    class Meta:
        model = StudioAsset
        fields = ["id", "name", "file", "url", "media_type", "alt_text", "size", "created_at"]
        read_only_fields = ["id", "url", "media_type", "size", "created_at"]
        extra_kwargs = {"name": {"required": False}}

    def get_url(self, obj) -> str | None:
        request = self.context.get("request")
        if not obj.file:
            return None
        return request.build_absolute_uri(obj.file.url) if request else obj.file.url

    def get_size(self, obj) -> int:
        try:
            return obj.file.size
        except (OSError, ValueError):
            return 0

    def validate_file(self, uploaded):
        from pathlib import Path
        content_type = getattr(uploaded, "content_type", "") or ""
        extension = Path(uploaded.name).suffix.lower()
        allowed = {
            "image": {"image/jpeg": {".jpg", ".jpeg"}, "image/png": {".png"}, "image/gif": {".gif"}, "image/webp": {".webp"}},
            "video": {"video/mp4": {".mp4"}, "video/webm": {".webm"}, "video/quicktime": {".mov"}},
            "audio": {"audio/mpeg": {".mp3"}, "audio/ogg": {".ogg", ".oga"}, "audio/wav": {".wav"}, "audio/mp4": {".m4a"}},
            "document": {"application/pdf": {".pdf"}},
        }
        media_type = next((kind for kind, types in allowed.items() if content_type in types and extension in types[content_type]), None)
        if media_type is None:
            raise serializers.ValidationError("Use a supported image, video, audio, or PDF file.")
        limit = 15 if media_type == "image" else 100 if media_type == "video" else 25
        if uploaded.size > limit * 1024 * 1024:
            raise serializers.ValidationError(f"This file exceeds the {limit} MB limit for {media_type} uploads.")
        owner = self.context["request"].user
        used = 0
        for asset in StudioAsset.objects.filter(owner=owner).only("file"):
            try:
                used += asset.file.size
            except (OSError, ValueError):
                continue
        if used + uploaded.size > 500 * 1024 * 1024:
            raise serializers.ValidationError("Your Studio library has reached its 500 MB storage limit.")
        self._validated_media_type = media_type
        return uploaded

    def update(self, instance, validated_data):
        if validated_data.get("file") is None:
            return super().update(instance, validated_data)
        storage, old_name = instance.file.storage, instance.file.name
        validated_data["media_type"] = self._validated_media_type
        instance = super().update(instance, validated_data)
        if old_name and old_name != instance.file.name:
            storage.delete(old_name)
        return instance

    def create(self, validated_data):
        uploaded = validated_data["file"]
        validated_data.setdefault("name", uploaded.name[:180])
        validated_data["media_type"] = self._validated_media_type
        return super().create(validated_data)


class PushDeviceSerializer(serializers.ModelSerializer):
    token = serializers.RegexField(r"^Expo(nent)?PushToken\[[A-Za-z0-9_\-]{1,200}\]$", max_length=255)
    install_id = serializers.CharField(write_only=True, required=False, min_length=32, max_length=128)
    class Meta:
        model = PushDevice
        fields = ["token", "platform", "install_id", "created_at", "last_seen_at"]
        read_only_fields = ["created_at", "last_seen_at"]
        # Uniqueness is handled by the upsert in the view, not by rejecting a known token.
        extra_kwargs = {"token": {"validators": []}}
