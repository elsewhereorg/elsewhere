import hashlib
import hmac
import secrets

from django.conf import settings
from django.db import transaction
from django.utils import timezone
from rest_framework import generics, permissions, status
from rest_framework.decorators import action
from rest_framework.viewsets import ModelViewSet
from rest_framework.response import Response
from rest_framework.views import APIView
from .models import AuditEvent, InstanceSettings, Notification, PushDevice, StudioAsset, StudioPage, StudioSite
from .notifications import hidden_actor_ids
from .serializers import PushDeviceSerializer, HealthSerializer, InstanceSettingsSerializer, NotificationSerializer, PublicStudioSiteSerializer, StudioAssetSerializer, StudioPageSerializer, StudioSiteSerializer

class HealthView(APIView):
    serializer_class = HealthSerializer
    permission_classes = [permissions.AllowAny]
    authentication_classes = []
    def get(self, request):
        return Response({"status": "ok", "instance": settings.INSTANCE_NAME})

class IsInstanceAdmin(permissions.BasePermission):
    def has_permission(self, request, view):
        return bool(request.user and request.user.is_staff)

class InstanceSettingsView(generics.GenericAPIView):
    permission_classes = [IsInstanceAdmin]
    serializer_class = InstanceSettingsSerializer
    def get(self, request):
        return Response(self.get_serializer(InstanceSettings.current()).data)
    def patch(self, request):
        instance = InstanceSettings.current()
        serializer = self.get_serializer(instance, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        before = {key: getattr(instance, key) for key in serializer.validated_data}
        instance = serializer.save()
        changes = {key: {"from": before[key], "to": getattr(instance, key)} for key in before if before[key] != getattr(instance, key)}
        if changes:
            AuditEvent.objects.create(actor=request.user, action="instance.settings.updated", target_type="InstanceSettings", target_id=str(instance.pk), metadata={"changes": changes}, ip_address=request.META.get("REMOTE_ADDR"))
        return Response(serializer.data)

class NotificationViewSet(ModelViewSet):
    serializer_class = NotificationSerializer
    permission_classes = [permissions.IsAuthenticated]
    http_method_names = ["get", "post", "delete", "head", "options"]
    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):
            return Notification.objects.none()
        qs = Notification.objects.filter(recipient=self.request.user).select_related("actor")
        return qs.exclude(actor_id__in=hidden_actor_ids(self.request.user))
    def create(self, request, *args, **kwargs):
        return Response({"detail": "Notifications are created by platform activity."}, status=status.HTTP_405_METHOD_NOT_ALLOWED)
    def destroy(self, request, *args, **kwargs):
        self.get_object().delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
    @action(detail=True, methods=["post"])
    def read(self, request, pk=None):
        notification = self.get_object()
        if notification.read_at is None:
            notification.read_at = timezone.now()
            notification.save(update_fields=["read_at"])
        return Response(self.get_serializer(notification).data)
    @action(detail=False, methods=["get"], url_path="unread-count")
    def unread_count(self, request):
        return Response({"count": self.get_queryset().filter(read_at__isnull=True).count()})
    @action(detail=False, methods=["post"])
    def read_all(self, request):
        Notification.objects.filter(recipient=request.user, read_at__isnull=True).update(read_at=timezone.now())
        return Response({"updated": True})

class StudioSiteView(generics.RetrieveUpdateAPIView):
    serializer_class = StudioSiteSerializer
    permission_classes = [permissions.IsAuthenticated]
    def get_object(self):
        # New sites start private: opening the editor must never publish anything.
        site, _ = StudioSite.objects.get_or_create(owner=self.request.user, defaults={"visibility": StudioSite.Visibility.PRIVATE})
        return site


class PublicStudioSiteView(generics.GenericAPIView):
    permission_classes = [permissions.AllowAny]
    authentication_classes = []
    serializer_class = PublicStudioSiteSerializer

    def get(self, request, handle):
        try:
            site = StudioSite.objects.select_related("owner").get(
                owner__handle=handle, owner__is_active=True, owner__is_discoverable=True,
                visibility=StudioSite.Visibility.PUBLIC,
            )
        except StudioSite.DoesNotExist:
            return Response({"detail": "Not found."}, status=status.HTTP_404_NOT_FOUND)

        return Response(self.get_serializer(site).data)


class StudioPagePermission(permissions.BasePermission):
    def has_object_permission(self, request, view, obj):
        if request.user.is_authenticated and obj.owner_id == request.user.id:
            return True
        return request.method in permissions.SAFE_METHODS and obj.status == StudioPage.Status.PUBLISHED and obj.visibility == StudioPage.Visibility.PUBLIC


class StudioPageViewSet(ModelViewSet):
    serializer_class = StudioPageSerializer
    permission_classes = [permissions.IsAuthenticatedOrReadOnly, StudioPagePermission]
    lookup_field = "slug"
    search_fields = ["title", "description"]
    filterset_fields = ["status", "visibility"]

    def get_queryset(self):
        qs = StudioPage.objects.select_related("owner")
        if not self.request.user.is_authenticated:
            return qs.none()
        return qs.filter(owner=self.request.user)

    def perform_create(self, serializer):
        from django.utils import timezone
        status_value = serializer.validated_data.get("status", StudioPage.Status.DRAFT)
        serializer.save(owner=self.request.user, published_at=timezone.now() if status_value == StudioPage.Status.PUBLISHED else None)

    def perform_update(self, serializer):
        from django.utils import timezone
        status_value = serializer.validated_data.get("status", serializer.instance.status)
        published_at = serializer.instance.published_at
        if status_value == StudioPage.Status.PUBLISHED and not published_at:
            published_at = timezone.now()
        elif status_value != StudioPage.Status.PUBLISHED:
            published_at = None
        serializer.save(published_at=published_at)


class StudioAssetViewSet(ModelViewSet):
    serializer_class = StudioAssetSerializer
    permission_classes = [permissions.IsAuthenticated]
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_queryset(self):
        if not self.request.user.is_authenticated:
            return StudioAsset.objects.none()
        return StudioAsset.objects.filter(owner=self.request.user)

    def perform_create(self, serializer):
        serializer.save(owner=self.request.user)

    def perform_destroy(self, instance):
        if instance.file:
            instance.file.delete(save=False)
        instance.delete()


class StudioPublicPageView(generics.GenericAPIView):
    permission_classes = [permissions.AllowAny]
    authentication_classes = []
    serializer_class = StudioPageSerializer

    def get(self, request, handle, slug):
        page = StudioPage.objects.filter(
            owner__handle=handle, owner__is_active=True, owner__is_discoverable=True,
            slug=slug,
            status=StudioPage.Status.PUBLISHED,
            visibility__in=[StudioPage.Visibility.PUBLIC, StudioPage.Visibility.UNLISTED],
        ).first()
        if page is None:
            return Response({"detail": "Not found."}, status=status.HTTP_404_NOT_FOUND)
        return Response(self.get_serializer(page).data)


def _hash_install_id(install_id):
    return hashlib.sha256(install_id.encode()).hexdigest()


class PushDeviceViewSet(ModelViewSet):
    """Register or remove this device's Expo push token. Users only ever see their own devices."""
    serializer_class = PushDeviceSerializer
    permission_classes = [permissions.IsAuthenticated]
    http_method_names = ["get", "post", "delete", "head", "options"]
    lookup_field = "token"
    lookup_value_regex = r"[^/]+"
    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):
            return PushDevice.objects.none()
        return PushDevice.objects.filter(user=self.request.user, disabled_at__isnull=True)
    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        with transaction.atomic():
            device = PushDevice.objects.select_for_update().filter(token=data["token"]).first()
            if device is None:
                # The server mints the install secret and returns it once; the app keeps it in secure
                # storage and presents it on every later registration of this token.
                install_id = secrets.token_urlsafe(32)
                device = PushDevice.objects.create(user=request.user, token=data["token"], platform=data["platform"], install_secret_hash=_hash_install_id(install_id))
                return Response({**self.get_serializer(device).data, "install_id": install_id}, status=status.HTTP_201_CREATED)
            # A known token only moves between accounts from the install holding its secret,
            # so knowing someone's push token is not enough to take over their notifications.
            presented = data.get("install_id") or ""
            if not hmac.compare_digest(device.install_secret_hash, _hash_install_id(presented)):
                return Response({"detail": "This push token is registered to another installation."}, status=status.HTTP_409_CONFLICT)
            device.user = request.user
            device.platform = data["platform"]
            device.disabled_at = None
            device.save()
        return Response(self.get_serializer(device).data, status=status.HTTP_200_OK)
    def perform_destroy(self, instance):
        # Sign-out disables the device instead of deleting it, so the token stays bound to this
        # install's secret and cannot be claimed by someone else before the owner signs in again.
        instance.disabled_at = timezone.now()
        instance.save(update_fields=["disabled_at"])
