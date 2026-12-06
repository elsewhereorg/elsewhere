from rest_framework import permissions, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response
from django.contrib.auth import get_user_model
from django.db import transaction
from django.db.models import Q
from .models import Conversation, Message, Participant
from .serializers import ConversationSerializer, MessageSerializer

class IsSenderOrReadOnly(permissions.BasePermission):
    def has_object_permission(self, request, view, obj):
        return request.method in permissions.SAFE_METHODS or obj.sender_id == request.user.id


class ConversationViewSet(viewsets.ModelViewSet):
    serializer_class = ConversationSerializer
    http_method_names = ["get", "post", "patch", "head", "options"]
    permission_classes = [permissions.IsAuthenticated]
    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):
            return Conversation.objects.none()
        return Conversation.objects.filter(participants=self.request.user).distinct().prefetch_related("participants", "messages").order_by("-updated_at", "-pk")
    def perform_create(self, serializer):
        participant_ids = self.request.data.get("participant_ids", [])
        if not isinstance(participant_ids, list) or not participant_ids:
            from rest_framework.exceptions import ValidationError
            raise ValidationError({"participant_ids": "Choose at least one other participant."})
        User = get_user_model()
        ids = {int(value) for value in participant_ids if str(value).isdigit()}
        if len(ids) != len(participant_ids) or self.request.user.pk in ids or not User.objects.filter(pk__in=ids, is_active=True).count() == len(ids):
            from rest_framework.exceptions import ValidationError
            raise ValidationError({"participant_ids": "One or more participants are invalid."})
        from apps.moderation.models import UserRelation
        if UserRelation.objects.filter(kind=UserRelation.Kind.BLOCK).filter(
            Q(owner_id=self.request.user.pk, target_id__in=ids) | Q(target_id=self.request.user.pk, owner_id__in=ids)
        ).exists():
            raise PermissionDenied("A conversation cannot be created with an account involved in a block.")
        with transaction.atomic():
            conversation = serializer.save(is_group=len(ids) > 1)
            Participant.objects.create(conversation=conversation, user=self.request.user)
            Participant.objects.bulk_create([Participant(conversation=conversation, user_id=user_id) for user_id in ids])

    @action(detail=True, methods=["post"], url_path="websocket-ticket")
    def websocket_ticket(self, request, pk=None):
        from django.core import signing
        conversation = self.get_object()
        ticket = signing.dumps({"user_id": request.user.pk, "conversation_id": conversation.pk}, salt="elsewhere.websocket")
        return Response({"ticket": ticket, "expires_in": 60, "path": f"/ws/conversations/{conversation.pk}/"})

    @action(detail=True, methods=["post"], permission_classes=[permissions.IsAuthenticated], url_path="mark-read")
    def mark_read(self, request, pk=None):
        from django.utils import timezone
        participant = Participant.objects.get(conversation=self.get_object(), user=request.user)
        participant.last_read_at = timezone.now()
        participant.save(update_fields=["last_read_at"])
        return Response({"read_at": participant.last_read_at})

class MessageViewSet(viewsets.ModelViewSet):
    serializer_class = MessageSerializer
    permission_classes = [permissions.IsAuthenticated, IsSenderOrReadOnly]
    filterset_fields = ["conversation"]
    ordering_fields = ["created_at"]
    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):
            return Message.objects.none()
        return Message.objects.filter(conversation__participants=self.request.user).select_related("sender").order_by("created_at")
    def perform_create(self, serializer):
        conversation = serializer.validated_data["conversation"]
        if not conversation.participants.filter(pk=self.request.user.pk).exists():
            raise PermissionDenied("You are not a participant in this conversation.")
        from apps.moderation.models import UserRelation
        other_ids = conversation.participants.exclude(pk=self.request.user.pk).values_list("pk", flat=True)
        if UserRelation.objects.filter(kind=UserRelation.Kind.BLOCK).filter(
            Q(owner_id=self.request.user.pk, target_id__in=other_ids) | Q(target_id=self.request.user.pk, owner_id__in=other_ids)
        ).exists():
            raise PermissionDenied("This message cannot be delivered because a participant has blocked the other account.")
        message = serializer.save(sender=self.request.user)
        from django.utils import timezone
        Conversation.objects.filter(pk=conversation.pk).update(updated_at=timezone.now())
        from apps.core.models import Notification
        for recipient in conversation.participants.exclude(pk=self.request.user.pk):
            Notification.objects.create(recipient=recipient, actor=self.request.user, kind="message", message=f"@{self.request.user.handle} sent you a message", target_type="conversation", target_id=str(conversation.pk))
        try:
            from asgiref.sync import async_to_sync
            from channels.layers import get_channel_layer
            from .serializers import MessageSerializer
            async_to_sync(get_channel_layer().group_send)(f"conversation_{conversation.pk}", {
                "type": "message.event",
                "message": MessageSerializer(message, context={"request": self.request}).data,
            })
        except Exception:
            import logging
            logging.getLogger(__name__).exception("Message saved but real-time fanout failed")
        return message

    def perform_update(self, serializer):
        from rest_framework.exceptions import ValidationError
        from django.utils import timezone
        instance = serializer.instance
        if serializer.validated_data.get("conversation", instance.conversation) != instance.conversation:
            raise ValidationError({"conversation": "A message cannot be moved to another conversation."})
        edited = "body" in serializer.validated_data and serializer.validated_data["body"] != instance.body
        serializer.save(edited_at=timezone.now()) if edited else serializer.save()
