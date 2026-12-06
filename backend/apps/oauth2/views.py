import secrets

from django.contrib.auth.hashers import check_password, make_password
from django.utils import timezone
from rest_framework import permissions, status, viewsets
from rest_framework.response import Response
from rest_framework.views import APIView
from drf_spectacular.utils import extend_schema
from apps.core.models import InstanceSettings
from apps.core.models import AuditEvent

from .models import OAuthApplication
from .serializers import OAuthApplicationSerializer


from rest_framework import serializers


class ClientCredentialsSerializer(serializers.Serializer):
    grant_type = serializers.ChoiceField(choices=["client_credentials"])
    client_id = serializers.CharField()
    client_secret = serializers.CharField(write_only=True)

    def to_internal_value(self, data):
        if isinstance(data, dict):
            unexpected = set(data) - set(self.fields)
            if unexpected:
                raise serializers.ValidationError({key: ["Unexpected parameter."] for key in sorted(unexpected)})
        return super().to_internal_value(data)


class ClientCredentialsResponseSerializer(serializers.Serializer):
    access_token = serializers.CharField()
    token_type = serializers.CharField()
    expires_in = serializers.IntegerField()
    scope = serializers.CharField(allow_blank=True)


class OAuthApplicationViewSet(viewsets.ModelViewSet):
    serializer_class = OAuthApplicationSerializer
    permission_classes = [permissions.IsAdminUser]
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_queryset(self):
        return OAuthApplication.objects.select_related("owner").order_by("-created_at")

    def perform_create(self, serializer):
        if not InstanceSettings.current().third_party_registration_enabled:
            from rest_framework.exceptions import PermissionDenied
            raise PermissionDenied("Third-party application registration is disabled on this instance.")
        client_id = secrets.token_urlsafe(24)
        client_secret = secrets.token_urlsafe(48)
        app = serializer.save(owner=self.request.user, client_id=client_id, client_secret_hash=make_password(client_secret))
        self._issued_secret = client_secret
        AuditEvent.objects.create(actor=self.request.user, action="oauth.application.created", target_type="OAuthApplication", target_id=str(app.pk), metadata={"name": app.name}, ip_address=self.request.META.get("REMOTE_ADDR"))

    def perform_update(self, serializer):
        app = serializer.instance
        before = {key: getattr(app, key) for key in serializer.validated_data}
        updated = serializer.save()
        changes = {key: {"from": before[key], "to": getattr(updated, key)} for key in before if before[key] != getattr(updated, key)}
        if changes:
            AuditEvent.objects.create(actor=self.request.user, action="oauth.application.updated", target_type="OAuthApplication", target_id=str(updated.pk), metadata={"changes": changes}, ip_address=self.request.META.get("REMOTE_ADDR"))

    def perform_destroy(self, instance):
        AuditEvent.objects.create(actor=self.request.user, action="oauth.application.deleted", target_type="OAuthApplication", target_id=str(instance.pk), metadata={"name": instance.name}, ip_address=self.request.META.get("REMOTE_ADDR"))
        instance.delete()

    def create(self, request, *args, **kwargs):
        response = super().create(request, *args, **kwargs)
        response.data["client_secret"] = self._issued_secret
        return response


class ClientCredentialsTokenView(APIView):
    authentication_classes = []
    permission_classes = [permissions.AllowAny]

    @extend_schema(request=ClientCredentialsSerializer, responses=ClientCredentialsResponseSerializer)
    def post(self, request):
        serializer = ClientCredentialsSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        client_id = serializer.validated_data["client_id"]
        client_secret = serializer.validated_data["client_secret"]
        app = OAuthApplication.objects.filter(client_id=client_id, is_active=True).select_related("owner").first()
        if not app or not app.owner.is_active or not check_password(client_secret, app.client_secret_hash):
            return Response({"detail": "Invalid client credentials."}, status=status.HTTP_401_UNAUTHORIZED)
        from django.core import signing
        token = "oc_" + signing.dumps({"client_id": app.client_id, "scope": app.scopes}, salt="elsewhere.oauth-client")
        app.last_used_at = timezone.now()
        app.save(update_fields=["last_used_at"])
        return Response({"access_token": token, "token_type": "Bearer", "expires_in": 3600, "scope": " ".join(app.scopes)})
