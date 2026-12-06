from rest_framework.throttling import SimpleRateThrottle, UserRateThrottle
from .models import OAuthApplication


class OAuthClientRateThrottle(SimpleRateThrottle):
    scope = "oauth_client"

    def allow_request(self, request, view):
        token = request.auth
        self.client_id = token.get("client_id") if token and hasattr(token, "get") else None
        if not self.client_id:
            return True
        self.rate = self.get_rate()
        self.num_requests, self.duration = self.parse_rate(self.rate)
        return super().allow_request(request, view)

    def get_cache_key(self, request, view):
        client_id = getattr(self, "client_id", None)
        if not client_id:
            return None
        self.client_id = client_id
        return self.cache_format % {"scope": self.scope, "ident": client_id}

    def get_rate(self):
        client_id = getattr(self, "client_id", None)
        if not client_id:
            return None
        app = OAuthApplication.objects.filter(client_id=client_id, is_active=True).only("rate_limit_per_hour").first()
        return f"{app.rate_limit_per_hour}/hour" if app else "1/hour"


class OAuthAwareUserRateThrottle(UserRateThrottle):
    """Per-user throttle that leaves OAuth clients to OAuthClientRateThrottle.

    OAuth principals have no pk, so the stock throttle put every client in one shared bucket.
    """
    def get_cache_key(self, request, view):
        from .authentication import OAuthClientPrincipal
        if isinstance(request.user, OAuthClientPrincipal):
            return None
        return super().get_cache_key(request, view)
