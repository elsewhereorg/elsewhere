from django.core import signing
from django.contrib.auth.models import AnonymousUser
from rest_framework import permissions
from rest_framework.authentication import BaseAuthentication, get_authorization_header
from rest_framework.exceptions import AuthenticationFailed

from .models import OAuthApplication


class OAuthClientPrincipal:
    is_authenticated = True
    is_anonymous = False
    is_staff = False
    is_superuser = False
    pk = None

    def __init__(self, application):
        self.application = application
        self.username = f"oauth:{application.client_id}"


class OAuthClientAuthentication(BaseAuthentication):
    def authenticate_header(self, request):
        return "Bearer"

    def authenticate(self, request):
        parts = get_authorization_header(request).split()
        if len(parts) != 2 or parts[0].lower() != b"bearer" or not parts[1].startswith(b"oc_"):
            return None
        if not request.path.startswith("/api/v1/external/") or request.method not in permissions.SAFE_METHODS:
            raise AuthenticationFailed("OAuth client tokens are limited to read-only external API access.")
        try:
            claims = signing.loads(parts[1][3:].decode(), salt="elsewhere.oauth-client", max_age=3600)
        except signing.BadSignature as exc:
            raise AuthenticationFailed("Invalid or expired OAuth client token.") from exc
        # A deactivated owner must not keep working API credentials, so check the account as well as the app.
        application = OAuthApplication.objects.filter(client_id=claims.get("client_id"), is_active=True, owner__is_active=True).first()
        if not application:
            raise AuthenticationFailed("OAuth application is inactive.")
        if "read" not in claims.get("scope", []):
            raise AuthenticationFailed("OAuth client token does not have the read scope.")
        return OAuthClientPrincipal(application), {"client_id": application.client_id, "scope": claims.get("scope", [])}


class OAuthClientExternalOnlyPermission(permissions.BasePermission):
    """OAuth clients are read-only principals limited to the external API."""
    def has_permission(self, request, view):
        from rest_framework.permissions import SAFE_METHODS
        if isinstance(request.user, OAuthClientPrincipal):
            return request.path.startswith("/api/v1/external/") and request.method in SAFE_METHODS and "read" in request.auth.get("scope", [])
        return True
