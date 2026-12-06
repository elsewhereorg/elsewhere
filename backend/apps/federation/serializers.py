from rest_framework import serializers
from .models import Follow

class FollowSerializer(serializers.ModelSerializer):
    class Meta:
        model = Follow
        fields = ["id", "follower", "following", "accepted", "created_at"]
        read_only_fields = ["id", "follower", "accepted", "created_at"]
    def validate(self, attrs):
        request = self.context["request"]
        if Follow.objects.filter(follower=request.user, following=attrs["following"]).exists():
            raise serializers.ValidationError({"following": "You already follow this account."})
        return attrs

    def validate_following(self, value):
        if value == self.context["request"].user:
            raise serializers.ValidationError("You cannot follow yourself.")
        return value
