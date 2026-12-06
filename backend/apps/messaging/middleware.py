from urllib.parse import parse_qs

from channels.db import database_sync_to_async
from django.core import signing
from django.contrib.auth import get_user_model


class JWTAuthMiddleware:
    """Authenticate sockets with a signed, conversation-scoped, short-lived ticket."""
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        query = parse_qs(scope.get("query_string", b"").decode("ascii", "ignore"))
        ticket = query.get("ticket", [""])[0]
        scope["user"] = await self.get_ticket_user(ticket, scope) if ticket else None
        return await self.app(scope, receive, send)

    @database_sync_to_async
    def get_ticket_user(self, ticket, scope):
        from django.contrib.auth.models import AnonymousUser
        try:
            data = signing.loads(ticket, salt="elsewhere.websocket", max_age=60)
            conversation_id = scope.get("url_route", {}).get("kwargs", {}).get("conversation_id")
            if str(data.get("conversation_id")) != str(conversation_id):
                return AnonymousUser()
            return get_user_model().objects.get(pk=data["user_id"], is_active=True)
        except Exception:
            return AnonymousUser()
