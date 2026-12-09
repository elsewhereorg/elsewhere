from django.contrib.auth import get_user_model
from rest_framework import serializers
from django.contrib.auth.password_validation import validate_password

from apps.core.uploads import validate_upload

User = get_user_model()

class UserSerializer(serializers.ModelSerializer):
    class Meta:
        model = User
        fields = ["id", "handle", "display_name", "bio", "avatar", "cover", "website", "is_discoverable", "animations_enabled", "email_verified", "created_at"]
        read_only_fields = ["id", "email_verified", "created_at"]

    def validate_cover(self, value):
        if not value:
            return value
        message = "Use a JPEG, PNG or WebP cover image up to 8 MB."
        if value.size > 8 * 1024 * 1024:
            raise serializers.ValidationError(message)
        # Type, file extension and magic bytes must all agree; the stored name keeps the extension, so a
        # file called .html that merely starts with PNG bytes must not get through.
        return validate_upload(value, {"image/jpeg", "image/png", "image/webp"}, message)

    def validate_avatar(self, value):
        if not value:
            return value
        message = "Use a JPEG, PNG, WebP or GIF avatar up to 5 MB."
        if value.size > 5 * 1024 * 1024:
            raise serializers.ValidationError(message)
        return validate_upload(value, {"image/jpeg", "image/png", "image/webp", "image/gif"}, message)


class CurrentUserSerializer(UserSerializer):
    onboarding_completed = serializers.BooleanField(read_only=True)
    is_staff = serializers.BooleanField(read_only=True)
    notification_preferences = serializers.JSONField(required=False)

    def validate_notification_preferences(self, value):
        allowed = {"social", "mentions", "worlds", "moderation"}
        if not isinstance(value, dict) or set(value) - allowed or any(not isinstance(enabled, bool) for enabled in value.values()):
            raise serializers.ValidationError("Choose notification preferences using supported categories and boolean values.")
        return value

    class Meta(UserSerializer.Meta):
        fields = UserSerializer.Meta.fields + ["onboarding_completed", "is_staff", "notification_preferences"]

class PublicProfileSerializer(serializers.ModelSerializer):
    follower_count = serializers.IntegerField(source="followers.count", read_only=True)
    following_count = serializers.IntegerField(source="following.count", read_only=True)
    is_following = serializers.SerializerMethodField()
    def get_is_following(self, obj) -> bool:
        request = self.context.get("request")
        if not request or not request.user.is_authenticated:
            return False
        return obj.followers.filter(follower=request.user, accepted=True).exists()
    class Meta:
        model = User
        fields = ["id", "handle", "display_name", "bio", "avatar", "cover", "website", "follower_count", "following_count", "is_following", "created_at"]
        read_only_fields = fields

class RegisterSerializer(serializers.ModelSerializer):
    password = serializers.CharField(write_only=True, min_length=10)
    class Meta:
        model = User
        fields = ["email", "username", "handle", "display_name", "password"]
    def validate_email(self, value):
        value = value.strip().lower()
        if User.objects.filter(email__iexact=value).exists():
            raise serializers.ValidationError("A user with that email already exists.")
        return value

    def validate_password(self, value):
        validate_password(value)
        return value
    def create(self, validated_data):
        return User.objects.create_user(**validated_data, is_staff=False, is_superuser=False)

class BrowserLoginSerializer(serializers.Serializer):
    email = serializers.EmailField()
    password = serializers.CharField(write_only=True, trim_whitespace=False)

class AccessTokenSerializer(serializers.Serializer):
    access = serializers.CharField(read_only=True)

class CSRFSerializer(serializers.Serializer):
    csrfToken = serializers.CharField(read_only=True)

class EmptySerializer(serializers.Serializer):
    pass

class VerifyEmailSerializer(serializers.Serializer):
    uid = serializers.CharField()
    token = serializers.CharField()

class PasswordResetRequestSerializer(serializers.Serializer):
    email = serializers.EmailField()

class PasswordResetConfirmSerializer(serializers.Serializer):
    uid = serializers.CharField()
    token = serializers.CharField()
    password = serializers.CharField(write_only=True, trim_whitespace=False)

class PasswordResetStatusSerializer(serializers.Serializer):
    request_token = serializers.CharField(max_length=128)

class VerificationDecisionSerializer(serializers.Serializer):
    decision = serializers.ChoiceField(choices=["approve", "reject"])

class VerificationRequestListSerializer(serializers.Serializer):
    results = serializers.ListField(child=serializers.DictField())
