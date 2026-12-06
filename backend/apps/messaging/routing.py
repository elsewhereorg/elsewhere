from django.urls import path
from .consumers import ConversationConsumer
from .middleware import JWTAuthMiddleware

websocket_urlpatterns = [path("ws/conversations/<int:conversation_id>/", JWTAuthMiddleware(ConversationConsumer.as_asgi()))]
