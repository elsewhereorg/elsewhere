from rest_framework import serializers
from .models import Conversation, Participant, Message
from apps.accounts.serializers import UserSerializer
from django.contrib.auth import get_user_model


class ConversationParticipantSerializer(serializers.ModelSerializer):
    class Meta:
        model = get_user_model()
        fields = ["id", "handle", "display_name", "avatar"]
        read_only_fields = fields

class MessageSerializer(serializers.ModelSerializer):
    sender = UserSerializer(read_only=True)
    class Meta:
        model = Message
        fields = ["id", "conversation", "sender", "body", "attachment", "reply_to", "created_at", "edited_at"]
        read_only_fields = ["id", "sender", "created_at", "edited_at"]

    def validate(self, attrs):
        body = attrs.get("body", getattr(self.instance, "body", ""))
        attachment = attrs.get("attachment", getattr(self.instance, "attachment", None))
        if not body.strip() and not attachment:
            raise serializers.ValidationError("A message needs text or an attachment.")
        if attachment and getattr(attachment, "size", 0) > 20 * 1024 * 1024:
            raise serializers.ValidationError({"attachment": "Attachments must be 20 MB or smaller."})
        if attachment and "attachment" in attrs:
            from apps.core.uploads import validate_upload
            validate_upload(attachment, {"image/jpeg", "image/png", "image/webp", "application/pdf", "text/plain"},
                            "Use a JPEG, PNG, WebP, PDF or plain-text attachment.", field="attachment")
        reply_to = attrs.get("reply_to")
        conversation = attrs.get("conversation", getattr(self.instance, "conversation", None))
        if reply_to and conversation and reply_to.conversation_id != conversation.pk:
            raise serializers.ValidationError({"reply_to": "Reply to a message in the same conversation."})
        return attrs

class ConversationSerializer(serializers.ModelSerializer):
    participant_ids = serializers.PrimaryKeyRelatedField(source="participants", many=True, read_only=True)
    participants = ConversationParticipantSerializer(many=True, read_only=True)
    last_message = serializers.SerializerMethodField()
    unread_count = serializers.SerializerMethodField()
    class Meta:
        model = Conversation
        fields = ["id", "title", "is_group", "participant_ids", "participants", "last_message", "unread_count", "created_at", "updated_at"]
        read_only_fields = ["id", "created_at", "updated_at"]
    def get_last_message(self, obj) -> dict | None:
        message = obj.messages.order_by("-created_at").first()
        return MessageSerializer(message, context=self.context).data if message else None

    def get_unread_count(self, obj) -> int:
        from .models import Participant
        user = self.context["request"].user
        participant = Participant.objects.filter(conversation=obj, user=user).first()
        if not participant:
            return 0
        unread = obj.messages.exclude(sender=user)
        if participant.last_read_at:
            unread = unread.filter(created_at__gt=participant.last_read_at)
        return unread.count()
