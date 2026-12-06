from django.conf import settings
from django.http import JsonResponse
from rest_framework.exceptions import AuthenticationFailed
from rest_framework_simplejwt.authentication import JWTAuthentication

class ExternalAPIAccessMiddleware:
    """Gate only the separately versioned external API surface.

    First-party /api/v1/ routes and /federation/ are intentionally independent.
    """
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        path = request.path
        needs_settings = path.startswith(("/api/v1/external/", "/api/docs/", "/api/schema/", "/api/v1/"))
        if not needs_settings:
            return self.get_response(request)
        from .models import InstanceSettings
        instance = InstanceSettings.objects.filter(pk=1).only("external_api_enabled", "api_docs_public", "maintenance_mode").first()
        external_enabled = instance.external_api_enabled if instance else settings.EXTERNAL_API_ENABLED
        docs_public = instance.api_docs_public if instance else settings.API_DOCS_PUBLIC
        maintenance_mode = instance.maintenance_mode if instance else False
        if path.startswith("/api/v1/external/") and not external_enabled:
            return JsonResponse({"detail": "External API access is disabled on this instance."}, status=503)
        if path.startswith(("/api/docs/", "/api/schema/")) and not docs_public and not request.user.is_staff:
            return JsonResponse({"detail": "API documentation is not public on this instance."}, status=403)
        if not maintenance_mode:
            return self.get_response(request)
        maintenance_exempt = {
            "/api/v1/health/", "/api/v1/auth/token/", "/api/v1/auth/token/refresh/",
            "/api/v1/auth/logout/", "/api/v1/auth/csrf/", "/api/v1/auth/me/",
            "/api/v1/auth/verify-email/", "/api/v1/auth/password-reset/",
            "/api/v1/auth/password-reset/confirm/", "/api/v1/auth/password-reset/status/", "/api/v1/instance/settings/",
        }
        # Django's AuthenticationMiddleware cannot see bearer tokens. Resolve the
        # JWT here so staff can reach admin APIs while maintenance is enabled.
        is_staff = bool(request.user.is_authenticated and request.user.is_staff)
        if not is_staff:
            try:
                authenticated = JWTAuthentication().authenticate(request)
                is_staff = bool(authenticated and authenticated[0].is_staff)
            except AuthenticationFailed:
                is_staff = False
        if maintenance_mode and path.startswith("/api/v1/") and path not in maintenance_exempt and not path.startswith("/api/v1/auth/password-reset/approved/") and not is_staff:
            return JsonResponse({"detail": "This instance is temporarily in maintenance mode."}, status=503)
        if maintenance_mode and path == "/api/v1/auth/me/" and request.method != "GET" and not is_staff:
            return JsonResponse({"detail": "This instance is temporarily in maintenance mode."}, status=503)
        return self.get_response(request)
