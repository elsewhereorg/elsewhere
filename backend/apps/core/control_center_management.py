from urllib.parse import urlparse

from django.conf import settings
from django.contrib.auth import get_user_model
from django.db.models import Q
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import serializers, status
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.communities.models import Membership, World
from .control_center import ControlCenterPermission
from .models import AuditEvent


class MemberSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    handle = serializers.CharField()
    display_name = serializers.CharField(allow_blank=True)
    email = serializers.EmailField()
    is_active = serializers.BooleanField()
    is_staff = serializers.BooleanField()
    date_joined = serializers.DateTimeField()


class MemberStatusSerializer(serializers.Serializer):
    is_active = serializers.BooleanField()


class MembersView(APIView):
    permission_classes = [ControlCenterPermission]

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        User = get_user_model()
        query = request.query_params.get("q", "").strip()
        try:
            limit = min(max(int(request.query_params.get("limit", 50)), 1), 200)
            offset = max(int(request.query_params.get("offset", 0)), 0)
        except ValueError:
            return Response({"detail": "limit and offset must be integers."}, status=status.HTTP_400_BAD_REQUEST)
        users = User.objects.all().order_by("-date_joined")
        if query:
            users = users.filter(Q(handle__icontains=query) | Q(display_name__icontains=query) | Q(email__icontains=query))
        count = users.count()
        return Response({"count": count, "results": MemberSerializer(users[offset:offset + limit], many=True).data})


class MemberDetailView(APIView):
    permission_classes = [ControlCenterPermission]

    @extend_schema(request=MemberStatusSerializer, responses=MemberSerializer)
    def patch(self, request, pk):
        User = get_user_model()
        try:
            user = User.objects.get(pk=pk)
        except User.DoesNotExist:
            return Response(status=status.HTTP_404_NOT_FOUND)
        serializer = MemberStatusSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        if set(request.data) != {"is_active"}:
            return Response({"detail": "Only is_active may be changed here."}, status=status.HTTP_400_BAD_REQUEST)
        if user.pk == request.user.pk and not serializer.validated_data["is_active"]:
            return Response({"detail": "You cannot deactivate your own administrator account."}, status=status.HTTP_400_BAD_REQUEST)
        user.is_active = serializer.validated_data["is_active"]
        user.save(update_fields=["is_active"])
        AuditEvent.objects.create(actor=request.user, action="member.activated" if user.is_active else "member.suspended", target_type="User", target_id=str(user.pk), metadata={"handle": user.handle}, ip_address=request.META.get("REMOTE_ADDR"))
        return Response(MemberSerializer(user).data)


class WorldRoleSerializer(serializers.Serializer):
    world_id = serializers.IntegerField()
    user_id = serializers.IntegerField()
    role = serializers.ChoiceField(choices=[Membership.Role.MEMBER, Membership.Role.MODERATOR])


class WorldRolesView(APIView):
    permission_classes = [ControlCenterPermission]

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        worlds = World.objects.select_related("owner").prefetch_related("memberships__user").order_by("name")[:200]
        results = [{"world_id": world.pk, "world_name": world.name, "owner_id": world.owner_id, "members": [{"user_id": item.user_id, "handle": item.user.handle, "role": item.role} for item in world.memberships.all()]} for world in worlds]
        return Response({"results": results})

    @extend_schema(request=WorldRoleSerializer, responses=OpenApiTypes.OBJECT)
    def patch(self, request):
        serializer = WorldRoleSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        values = serializer.validated_data
        try:
            membership = Membership.objects.select_related("world", "user").get(world_id=values["world_id"], user_id=values["user_id"])
        except Membership.DoesNotExist:
            return Response({"detail": "World membership not found."}, status=status.HTTP_404_NOT_FOUND)
        if membership.world.owner_id == membership.user_id:
            return Response({"detail": "The World owner role cannot be changed here."}, status=status.HTTP_400_BAD_REQUEST)
        previous = membership.role
        membership.role = values["role"]
        membership.save(update_fields=["role"])
        AuditEvent.objects.create(actor=request.user, action="world.membership.role_changed", target_type="Membership", target_id=str(membership.pk), metadata={"world_id": membership.world_id, "user_id": membership.user_id, "from": previous, "to": membership.role}, ip_address=request.META.get("REMOTE_ADDR"))
        return Response({"world_id": membership.world_id, "user_id": membership.user_id, "role": membership.role})


class StorageStatusView(APIView):
    permission_classes = [ControlCenterPermission]

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        backend = settings.STORAGES.get("default", {}).get("BACKEND", "django.core.files.storage.FileSystemStorage")
        is_s3 = "s3" in backend.lower()
        endpoint = getattr(settings, "AWS_S3_ENDPOINT_URL", "") or getattr(settings, "S3_ENDPOINT_URL", "")
        return Response({
            "provider": "S3-compatible object storage" if is_s3 else "Local filesystem",
            "backend": backend,
            "configured": bool(getattr(settings, "AWS_STORAGE_BUCKET_NAME", "")) if is_s3 else True,
            "bucket": getattr(settings, "AWS_STORAGE_BUCKET_NAME", "") if is_s3 else None,
            "endpoint_host": urlparse(endpoint).hostname if endpoint else None,
            "region": getattr(settings, "AWS_S3_REGION_NAME", None) if is_s3 else None,
            "credentials_present": bool(getattr(settings, "AWS_ACCESS_KEY_ID", "") and getattr(settings, "AWS_SECRET_ACCESS_KEY", "")) if is_s3 else None,
            "checked_at": timezone.now(),
        })
