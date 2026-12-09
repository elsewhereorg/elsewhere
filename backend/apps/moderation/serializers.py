from rest_framework import serializers
from .models import Report, ReportAppeal, UserRelation

class ReportSerializer(serializers.ModelSerializer):
    TARGET_TYPES = {"profile", "user", "post", "moment", "article", "world", "discussion", "question", "message"}

    def validate_target_type(self, value):
        if value not in self.TARGET_TYPES:
            raise serializers.ValidationError("Choose a supported content type.")
        return value

    def validate(self, attrs):
        from django.contrib.auth import get_user_model
        from apps.publishing.models import BlogArticle, Moment, Post
        from apps.communities.models import Discussion, Question, World
        from apps.messaging.models import Message

        target_type = attrs.get("target_type", getattr(self.instance, "target_type", ""))
        target_id = str(attrs.get("target_id", getattr(self.instance, "target_id", "")))
        models_by_type = {
            "profile": get_user_model(), "user": get_user_model(), "post": Post,
            "moment": Moment, "article": BlogArticle, "world": World,
            "discussion": Discussion, "question": Question, "message": Message,
        }
        model = models_by_type.get(target_type)
        if model is None or not target_id.isdecimal() or not model.objects.filter(pk=target_id).exists():
            raise serializers.ValidationError({"target_id": "That content could not be found."})
        return attrs

    class Meta:
        model = Report
        fields = ["id", "reporter", "target_type", "target_id", "reason", "details", "status", "assigned_to", "created_at", "updated_at", "resolved_at"]
        read_only_fields = ["id", "reporter", "status", "assigned_to", "created_at", "updated_at", "resolved_at"]

class UserRelationSerializer(serializers.ModelSerializer):
    target_handle = serializers.CharField(source="target.handle", read_only=True)
    target_display_name = serializers.CharField(source="target.display_name", read_only=True)
    target_avatar = serializers.SerializerMethodField()
    def get_target_avatar(self, obj) -> str | None:
        return obj.target.avatar.url if obj.target.avatar else None
    class Meta:
        model = UserRelation
        fields = ["id", "target", "target_handle", "target_display_name", "target_avatar", "kind", "created_at"]
        read_only_fields = ["id", "created_at"]
    def validate_target(self, target):
        request = self.context["request"]
        if target.pk == request.user.pk:
            raise serializers.ValidationError("You cannot block or mute your own account.")
        return target
    def validate(self, attrs):
        if UserRelation.objects.filter(owner=self.context["request"].user, target=attrs.get("target"), kind=attrs.get("kind")).exists():
            raise serializers.ValidationError("This block or mute already exists.")
        return attrs

class ReportAppealSerializer(serializers.ModelSerializer):
    class Meta:
        model = ReportAppeal
        fields = ["id", "report", "appellant", "statement", "status", "reviewer", "review_notes", "created_at", "reviewed_at"]
        read_only_fields = ["id", "appellant", "status", "reviewer", "review_notes", "created_at", "reviewed_at"]
