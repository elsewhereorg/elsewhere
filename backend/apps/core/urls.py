from django.urls import include, path
from rest_framework.routers import DefaultRouter
from .views import NotificationViewSet, PushDeviceViewSet, PublicStudioSiteView, StudioAssetViewSet, StudioPageViewSet, StudioPublicPageView, StudioSiteView
from .control_center_management import MembersView, MemberDetailView, WorldRolesView, StorageStatusView

router = DefaultRouter()
router.register("notifications", NotificationViewSet, basename="notification")
router.register("push-devices", PushDeviceViewSet, basename="push-device")
router.register("studio/pages", StudioPageViewSet, basename="studio-page")
router.register("studio/assets", StudioAssetViewSet, basename="studio-asset")

urlpatterns = [
    path("studio/site/", StudioSiteView.as_view(), name="studio-site"),
    path("studio/sites/<slug:handle>/", PublicStudioSiteView.as_view(), name="public-studio-site"),
    path("studio/pages/<slug:handle>/<slug:slug>/", StudioPublicPageView.as_view(), name="public-studio-page"),
    path("control-center/members/", MembersView.as_view(), name="control-center-members"),
    path("control-center/members/<int:pk>/", MemberDetailView.as_view(), name="control-center-member-detail"),
    path("control-center/world-roles/", WorldRolesView.as_view(), name="control-center-world-roles"),
    path("control-center/storage/", StorageStatusView.as_view(), name="control-center-storage"),
    path("", include(router.urls)),
]
