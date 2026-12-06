from urllib.parse import urlsplit

from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.validators import URLValidator
from rest_framework import serializers
from .models import OAuthApplication


class OAuthApplicationSerializer(serializers.ModelSerializer):
    class Meta:
        model = OAuthApplication
        fields = ["id", "name", "client_id", "redirect_uris", "scopes", "rate_limit_per_hour", "is_active", "created_at", "last_used_at"]
        read_only_fields = ["id", "client_id", "created_at", "last_used_at"]

    def validate_redirect_uris(self, values):
        if not isinstance(values, list) or len(values) > 20:
            raise serializers.ValidationError("Provide at most 20 redirect URIs.")
        validator = URLValidator(schemes=["https"])
        seen = set()
        for value in values:
            if not isinstance(value, str) or not value or value != value.strip() or any(ord(char) < 32 or char.isspace() for char in value) or "\\" in value:
                raise serializers.ValidationError("Redirect URIs must be valid absolute HTTPS URLs without whitespace or backslashes.")
            try:
                parsed = urlsplit(value)
                validator(value)
                # Accessing port also rejects malformed port values.
                parsed.port
            except (TypeError, ValueError, DjangoValidationError):
                raise serializers.ValidationError("Redirect URIs must be valid absolute HTTPS URLs.")
            if not parsed.hostname or parsed.username is not None or parsed.password is not None or parsed.fragment:
                raise serializers.ValidationError("Redirect URIs must include a host and cannot contain credentials or fragments.")
            if value in seen:
                raise serializers.ValidationError("Redirect URIs must be unique.")
            seen.add(value)
        return values

    def validate_rate_limit_per_hour(self, value):
        if not 1 <= value <= 100000:
            raise serializers.ValidationError("Rate limit must be between 1 and 100000 requests per hour.")
        return value

    def validate_scopes(self, values):
        if not isinstance(values, list) or any(scope not in {"read"} for scope in values):
            raise serializers.ValidationError("Only the read scope is currently supported.")
        return list(dict.fromkeys(values))
