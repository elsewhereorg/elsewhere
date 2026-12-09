import os

from django.conf import settings
from django.conf.urls.static import static
from django.contrib import admin
from django.urls import include, path
from rest_framework.routers import DefaultRouter
from drf_spectacular.views import SpectacularAPIView, SpectacularSwaggerView

from apps.accounts.views import (RegisterView, ProfileViewSet, MeView, CSRFView,
    BrowserTokenView, BrowserRefreshView, BrowserLogoutView, VerifyEmailView,
    PasswordResetRequestView, PasswordResetConfirmView, PasswordResetStatusView, PasswordResetDeliveryView,
    ControlCenterVerificationListView, ControlCenterVerificationReviewView, OnboardingCompleteView)
from apps.core.views import HealthView, InstanceSettingsView
from apps.communities.views import WorldViewSet, ChannelViewSet, DiscussionViewSet, QuestionViewSet, AnswerViewSet, ExternalWorldViewSet
from apps.publishing.views import PostViewSet, MomentViewSet, BlogArticleViewSet, ExternalPostViewSet, ExternalBlogViewSet, StudioBlogViewSet, PublicBlogView, PublicBlogDirectoryView, BlogFeedView, RecommendationControlView
from apps.messaging.views import ConversationViewSet, MessageViewSet
from apps.federation.views import FollowViewSet, WebFingerView, NodeInfoDiscoveryView
from apps.core.control_center import ControlCenterOverviewView, ControlCenterAuditView, ControlCenterFederationView, ControlCenterFederationDetailView

def media_urlpatterns():
    """Serve local uploads when running the dev server. Production uses nginx (compose) or S3, never Django."""
    if os.getenv("AWS_STORAGE_BUCKET_NAME"):
        return []
    return static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)


router = DefaultRouter()
router.register("profiles", ProfileViewSet, basename="profile")
router.register("worlds", WorldViewSet, basename="world")
router.register("channels", ChannelViewSet, basename="channel")
router.register("discussions", DiscussionViewSet, basename="discussion")
router.register("questions", QuestionViewSet, basename="question")
router.register("answers", AnswerViewSet, basename="answer")
router.register("posts", PostViewSet, basename="post")
router.register("moments", MomentViewSet, basename="moment")
router.register("blogs", BlogArticleViewSet, basename="blog")
router.register("studio/blogs", StudioBlogViewSet, basename="studio-blog")
router.register("conversations", ConversationViewSet, basename="conversation")
router.register("messages", MessageViewSet, basename="message")
router.register("follows", FollowViewSet, basename="follow")

external_router = DefaultRouter()
external_router.register("worlds", ExternalWorldViewSet, basename="external-world")
external_router.register("posts", ExternalPostViewSet, basename="external-post")
external_router.register("blogs", ExternalBlogViewSet, basename="external-blog")

urlpatterns = [
    path("django-admin/", admin.site.urls),
    path(".well-known/webfinger", WebFingerView.as_view(), name="webfinger"),
    path(".well-known/nodeinfo", NodeInfoDiscoveryView.as_view(), name="nodeinfo-discovery"),
    path("api/v1/health/", HealthView.as_view(), name="health"),
    path("api/v1/instance/settings/", InstanceSettingsView.as_view(), name="instance-settings"),
    path("api/v1/recommendation-controls/", RecommendationControlView.as_view(), name="recommendation-controls"),
    path("api/v1/recommendation-controls/<int:pk>/", RecommendationControlView.as_view(), name="recommendation-control-detail"),
    path("api/v1/blogs/directory/", PublicBlogDirectoryView.as_view(), name="public-blog-directory"),
    path("api/v1/blogs/by-handle/<slug:handle>/rss.xml", BlogFeedView.as_view(), name="blog-feed-default"),
    path("api/v1/blogs/by-handle/<slug:handle>/<slug:slug>/rss.xml", BlogFeedView.as_view(), name="blog-feed"),
    path("api/v1/blogs/by-handle/<slug:handle>/<slug:slug>/", PublicBlogView.as_view(), name="public-blog-profile"),
    path("api/v1/blogs/by-handle/<slug:handle>/", PublicBlogView.as_view(), name="legacy-public-blog-profile"),
    path("api/v1/control-center/overview/", ControlCenterOverviewView.as_view(), name="control-center-overview"),
    path("api/v1/control-center/audit-events/", ControlCenterAuditView.as_view(), name="control-center-audit-events"),
    path("api/v1/control-center/federation/", ControlCenterFederationView.as_view(), name="control-center-federation"),
    path("api/v1/control-center/federation/<int:pk>/", ControlCenterFederationDetailView.as_view(), name="control-center-federation-detail"),
    path("api/v1/auth/register/", RegisterView.as_view(), name="register"),
    path("api/v1/auth/me/", MeView.as_view(), name="me"),
    path("api/v1/auth/onboarding/complete/", OnboardingCompleteView.as_view(), name="onboarding-complete"),
    path("api/v1/auth/csrf/", CSRFView.as_view(), name="auth-csrf"),
    path("api/v1/auth/token/", BrowserTokenView.as_view(), name="token_obtain_pair"),
    path("api/v1/auth/token/refresh/", BrowserRefreshView.as_view(), name="token_refresh"),
    path("api/v1/auth/logout/", BrowserLogoutView.as_view(), name="browser-logout"),
    path("api/v1/auth/verify-email/", VerifyEmailView.as_view(), name="verify-email"),
    path("api/v1/auth/password-reset/", PasswordResetRequestView.as_view(), name="password-reset"),
    path("api/v1/auth/password-reset/confirm/", PasswordResetConfirmView.as_view(), name="password-reset-confirm"),
    path("api/v1/auth/password-reset/status/", PasswordResetStatusView.as_view(), name="password-reset-status"),
    path("api/v1/auth/password-reset/approved/<int:pk>/", PasswordResetDeliveryView.as_view(), name="password-reset-approved-delivery"),
    path("api/v1/control-center/verifications/", ControlCenterVerificationListView.as_view(), name="control-center-verifications"),
    path("api/v1/control-center/verifications/<int:pk>/", ControlCenterVerificationReviewView.as_view(), name="control-center-verification-review"),
    path("api/v1/", include(router.urls)),
    path("api/v1/", include("apps.core.urls")),
    path("api/v1/", include("apps.moderation.urls")),
    path("api/v1/oauth/", include("apps.oauth2.urls")),
    path("api/v1/external/", include(external_router.urls)),
    path("api/schema/", SpectacularAPIView.as_view(), name="schema"),
    path("api/docs/", SpectacularSwaggerView.as_view(url_name="schema"), name="api-docs"),
    path("federation/", include("apps.federation.urls")),
]
urlpatterns += media_urlpatterns()
