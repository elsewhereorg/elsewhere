from rest_framework import serializers
from drf_spectacular.utils import extend_schema_field
from .models import Announcement, EventRSVP, World, WorldEvent, Membership, Channel, Discussion, DiscussionReply, Question, Answer
from apps.accounts.serializers import UserSerializer

class WorldSerializer(serializers.ModelSerializer):
    owner = UserSerializer(read_only=True)
    slug = serializers.SlugField(required=False, allow_blank=True)
    member_count = serializers.IntegerField(source="memberships.count", read_only=True)
    is_member = serializers.SerializerMethodField()
    def get_is_member(self, obj) -> bool:
        user = self.context["request"].user
        return user.is_authenticated and obj.memberships.filter(user=user).exists()
    class Meta:
        model = World
        fields = ["id", "name", "slug", "description", "category", "rules", "accent", "cover", "owner", "visibility", "member_count", "is_member", "created_at"]
        read_only_fields = ["id", "owner", "created_at"]

    def validate_slug(self, value):
        if value:
            taken = World.objects.filter(slug=value)
            if self.instance:
                taken = taken.exclude(pk=self.instance.pk)
            if taken.exists():
                raise serializers.ValidationError("A World with this address already exists.")
        return value

    def validate_accent(self, value):
        if value not in {"graphite", "stone", "olive", "clay"}:
            raise serializers.ValidationError("Choose a supported community palette.")
        return value

    def validate_rules(self, value):
        if len(value) > 5000:
            raise serializers.ValidationError("Community rules must be 5,000 characters or fewer.")
        return value

    def validate_cover(self, value):
        if not value:
            return value
        content_type = getattr(value, "content_type", "") or ""
        if content_type not in {"image/jpeg", "image/png", "image/webp"} or value.size > 5 * 1024 * 1024:
            raise serializers.ValidationError("Use a JPEG, PNG or WebP cover image up to 5 MB.")
        from apps.core.uploads import validate_upload
        validate_upload(value, {"image/jpeg", "image/png", "image/webp"}, "Use a JPEG, PNG or WebP cover image up to 5 MB.")
        return value

class MembershipSerializer(serializers.ModelSerializer):
    class Meta:
        model = Membership
        fields = ["id", "world", "user", "role", "joined_at"]
        read_only_fields = ["id", "user", "role", "joined_at"]

class ChannelSerializer(serializers.ModelSerializer):
    class Meta:
        model = Channel
        fields = ["id", "world", "name", "description", "is_announcement", "created_at"]
        read_only_fields = ["id", "created_at"]

class DiscussionReplySerializer(serializers.ModelSerializer):
    author = UserSerializer(read_only=True)
    children = serializers.SerializerMethodField()
    @extend_schema_field(serializers.ListField(child=serializers.DictField()))
    def get_children(self, obj):
        return DiscussionReplySerializer(obj.children.all(), many=True, context=self.context).data
    def validate(self, attrs):
        discussion = attrs.get("discussion", getattr(self.instance, "discussion", None))
        parent = attrs.get("parent")
        if parent and discussion and parent.discussion_id != discussion.id:
            raise serializers.ValidationError({"parent": "A nested reply must belong to the same discussion."})
        return attrs
    class Meta:
        model = DiscussionReply
        fields = ["id", "discussion", "author", "parent", "body", "children", "created_at"]
        read_only_fields = ["id", "author", "created_at"]

class DiscussionSerializer(serializers.ModelSerializer):
    author = UserSerializer(read_only=True)
    reply_count = serializers.IntegerField(source="replies.count", read_only=True)
    replies = serializers.SerializerMethodField()
    vote_score = serializers.SerializerMethodField()
    viewer_vote = serializers.SerializerMethodField()
    @extend_schema_field(DiscussionReplySerializer(many=True))
    def get_replies(self, obj):
        roots = obj.replies.filter(parent__isnull=True).select_related("author").prefetch_related("children__author")
        return DiscussionReplySerializer(roots, many=True, context=self.context).data
    @extend_schema_field(serializers.IntegerField())
    def get_vote_score(self, obj) -> int:
        from django.db.models import Sum
        return obj.votes.aggregate(score=Sum("value"))["score"] or 0
    @extend_schema_field(serializers.IntegerField())
    def get_viewer_vote(self, obj) -> int:
        request = self.context.get("request")
        if not request or not request.user.is_authenticated:
            return 0
        return obj.votes.filter(user=request.user).values_list("value", flat=True).first() or 0
    def validate(self, attrs):
        world = attrs.get("world", getattr(self.instance, "world", None))
        channel = attrs.get("channel", getattr(self.instance, "channel", None))
        if channel and world and channel.world_id != world.pk:
            raise serializers.ValidationError({"channel": "Choose a channel that belongs to this World."})
        return attrs

    class Meta:
        model = Discussion
        fields = ["id", "world", "channel", "author", "title", "body", "is_pinned", "vote_score", "viewer_vote", "reply_count", "replies", "created_at", "updated_at"]
        read_only_fields = ["id", "author", "is_pinned", "created_at", "updated_at"]

class AnswerSerializer(serializers.ModelSerializer):
    vote_score = serializers.SerializerMethodField()
    viewer_vote = serializers.SerializerMethodField()
    question_title = serializers.CharField(source="question.title", read_only=True)
    @extend_schema_field(serializers.IntegerField())
    def get_vote_score(self, obj) -> int:
        from django.db.models import Sum
        return obj.votes.aggregate(score=Sum("value"))["score"] or 0
    @extend_schema_field(serializers.IntegerField())
    def get_viewer_vote(self, obj) -> int:
        request = self.context.get("request")
        if not request or not request.user.is_authenticated:
            return 0
        return obj.votes.filter(user=request.user).values_list("value", flat=True).first() or 0
    def validate(self, attrs):
        if self.instance and "question" in attrs and attrs["question"] != self.instance.question:
            raise serializers.ValidationError({"question": "An answer cannot be moved to another question."})
        return attrs

    class Meta:
        model = Answer
        fields = ["id", "question", "question_title", "author", "body", "is_accepted", "vote_score", "viewer_vote", "created_at"]
        read_only_fields = ["id", "author", "is_accepted", "created_at"]

class QuestionSerializer(serializers.ModelSerializer):
    author = UserSerializer(read_only=True)
    answers = AnswerSerializer(many=True, read_only=True)
    class Meta:
        model = Question
        fields = ["id", "author", "world", "title", "body", "topics", "answers", "created_at"]
        read_only_fields = ["id", "author", "created_at"]


class WorldMemberSerializer(serializers.ModelSerializer):
    user = UserSerializer(read_only=True)

    class Meta:
        model = Membership
        fields = ["id", "user", "role", "joined_at"]
        read_only_fields = fields


class WorldEventSerializer(serializers.ModelSerializer):
    created_by = UserSerializer(read_only=True)
    going_count = serializers.SerializerMethodField()
    interested_count = serializers.SerializerMethodField()
    viewer_response = serializers.SerializerMethodField()

    class Meta:
        model = WorldEvent
        fields = ["id", "world", "title", "description", "location", "starts_at", "ends_at", "created_by", "going_count", "interested_count", "viewer_response", "created_at"]
        read_only_fields = ["id", "world", "created_by", "created_at"]

    def get_going_count(self, obj) -> int:
        return obj.rsvps.filter(response=EventRSVP.Response.GOING).count()

    def get_interested_count(self, obj) -> int:
        return obj.rsvps.filter(response=EventRSVP.Response.INTERESTED).count()

    def get_viewer_response(self, obj) -> str | None:
        user = self.context["request"].user
        if not user.is_authenticated:
            return None
        rsvp = obj.rsvps.filter(user=user).first()
        return rsvp.response if rsvp else None

    def validate_title(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Give the event a title.")
        return value

    def validate(self, attrs):
        starts_at = attrs.get("starts_at", getattr(self.instance, "starts_at", None))
        ends_at = attrs.get("ends_at", getattr(self.instance, "ends_at", None))
        if starts_at and ends_at and ends_at <= starts_at:
            raise serializers.ValidationError({"ends_at": "The event must end after it starts."})
        return attrs


class AnnouncementSerializer(serializers.ModelSerializer):
    author = UserSerializer(read_only=True)

    class Meta:
        model = Announcement
        fields = ["id", "world", "author", "title", "body", "is_pinned", "created_at"]
        read_only_fields = ["id", "world", "author", "created_at"]

    def validate_title(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Give the announcement a title.")
        return value
