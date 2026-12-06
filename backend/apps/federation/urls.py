from django.urls import path
from .views import NodeInfoView, ActorView, InboxView, OutboxView, WebFingerView

urlpatterns = [
    path("nodeinfo/2.0/", NodeInfoView.as_view(), name="nodeinfo"),
    path(".well-known/webfinger", WebFingerView.as_view(), name="webfinger"),
    path("users/<slug:handle>/", ActorView.as_view(), name="activitypub-actor"),
    path("users/<slug:handle>/inbox/", InboxView.as_view(), name="activitypub-inbox"),
    path("users/<slug:handle>/outbox/", OutboxView.as_view(), name="activitypub-outbox"),
]
