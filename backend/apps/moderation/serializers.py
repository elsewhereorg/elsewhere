from rest_framework import serializers
from .models import Report, ReportAppeal, UserRelation

class ReportSerializer(serializers.ModelSerializer):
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
