from django.conf import settings as django_settings
from django.contrib.auth import get_user_model
from rest_framework import permissions, status
from rest_framework import serializers
from rest_framework.response import Response
from rest_framework.views import APIView
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema

from apps.communities.models import World
from apps.federation.models import Delivery, RemoteInstance
from apps.messaging.models import Conversation, Message
from apps.publishing.models import BlogArticle, Post
from .models import AuditEvent, InstanceSettings, PushDevice


class ControlCenterPermission(permissions.BasePermission):
    def has_permission(self, request, view):
        return bool(request.user and request.user.is_authenticated and request.user.is_staff)


class ControlCenterOverviewSerializer(serializers.Serializer):
    instance = serializers.DictField()
    counts = serializers.DictField()
    push = serializers.DictField()


class ControlCenterAuditEventSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    action = serializers.CharField()
    actor = serializers.CharField(allow_null=True)
    target_type = serializers.CharField(allow_blank=True)
    target_id = serializers.CharField(allow_blank=True)
    metadata = serializers.JSONField()
    ip_address = serializers.IPAddressField(allow_null=True)
    created_at = serializers.DateTimeField()


class ControlCenterRemoteInstanceSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    domain = serializers.CharField()
    software = serializers.CharField(allow_blank=True)
    software_version = serializers.CharField(allow_blank=True)
    is_blocked = serializers.BooleanField()
    last_seen_at = serializers.DateTimeField(allow_null=True)
    created_at = serializers.DateTimeField()


class ControlCenterBlockRemoteInstanceSerializer(serializers.Serializer):
    is_blocked = serializers.BooleanField()


class ControlCenterOverviewView(APIView):
    permission_classes = [ControlCenterPermission]

    @extend_schema(responses=ControlCenterOverviewSerializer)
    def get(self, request):
        settings = InstanceSettings.current()
        return Response({
            "instance": {"name": settings.name, "description": settings.description, "maintenance_mode": settings.maintenance_mode, "external_api_enabled": settings.external_api_enabled, "third_party_registration_enabled": settings.third_party_registration_enabled},
            "counts": {"members": get_user_model().objects.count(), "posts": Post.objects.count(), "blogs": BlogArticle.objects.count(), "worlds": World.objects.count(), "conversations": Conversation.objects.count(), "messages": Message.objects.count(), "remote_instances": RemoteInstance.objects.count(), "pending_deliveries": Delivery.objects.filter(delivered_at__isnull=True).count(), "push_devices": PushDevice.objects.filter(disabled_at__isnull=True).count()},
            "push": {"enabled": django_settings.PUSH_ENABLED},
        })


class ControlCenterAuditView(APIView):
    permission_classes = [ControlCenterPermission]

    @extend_schema(responses=ControlCenterAuditEventSerializer(many=True))
    def get(self, request):
        try:
            limit = min(max(int(request.query_params.get("limit", 50)), 1), 200)
        except ValueError:
            return Response({"detail": "limit must be an integer."}, status=status.HTTP_400_BAD_REQUEST)
        events = AuditEvent.objects.select_related("actor")[:limit]
        return Response([{"id": event.pk, "action": event.action, "actor": event.actor.handle if event.actor else None, "target_type": event.target_type, "target_id": event.target_id, "metadata": event.metadata, "ip_address": event.ip_address, "created_at": event.created_at} for event in events])


class ControlCenterFederationView(APIView):
    permission_classes = [ControlCenterPermission]

    @extend_schema(responses=ControlCenterRemoteInstanceSerializer(many=True))
    def get(self, request):
        instances = RemoteInstance.objects.all().order_by("domain")
        return Response([{"id": item.pk, "domain": item.domain, "software": item.software, "software_version": item.software_version, "is_blocked": item.is_blocked, "last_seen_at": item.last_seen_at, "created_at": item.created_at} for item in instances])

class ControlCenterFederationDetailView(APIView):
    permission_classes = [ControlCenterPermission]

    @extend_schema(responses=ControlCenterRemoteInstanceSerializer)
    def get(self, request, pk):
        try:
            item = RemoteInstance.objects.get(pk=pk)
        except RemoteInstance.DoesNotExist:
            return Response(status=status.HTTP_404_NOT_FOUND)
        return Response({"id": item.pk, "domain": item.domain, "software": item.software, "software_version": item.software_version, "is_blocked": item.is_blocked, "last_seen_at": item.last_seen_at, "created_at": item.created_at})

    @extend_schema(request=ControlCenterBlockRemoteInstanceSerializer, responses=ControlCenterRemoteInstanceSerializer)
    def patch(self, request, pk):
        try:
            instance = RemoteInstance.objects.get(pk=pk)
        except RemoteInstance.DoesNotExist:
            return Response(status=status.HTTP_404_NOT_FOUND)
        if not isinstance(request.data, dict) or set(request.data) != {"is_blocked"} or not isinstance(request.data["is_blocked"], bool):
            return Response({"detail": "Provide only a boolean is_blocked value."}, status=status.HTTP_400_BAD_REQUEST)
        instance.is_blocked = request.data["is_blocked"]
        instance.save(update_fields=["is_blocked"])
        AuditEvent.objects.create(actor=request.user, action="federation.instance.blocked" if instance.is_blocked else "federation.instance.unblocked", target_type="RemoteInstance", target_id=str(instance.pk), ip_address=request.META.get("REMOTE_ADDR"))
        return Response({"id": instance.pk, "domain": instance.domain, "software": instance.software, "software_version": instance.software_version, "is_blocked": instance.is_blocked, "last_seen_at": instance.last_seen_at, "created_at": instance.created_at})
