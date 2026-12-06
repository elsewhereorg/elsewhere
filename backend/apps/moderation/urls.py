from rest_framework.routers import DefaultRouter
from .views import ReportViewSet, ReportAppealViewSet, UserRelationViewSet

router = DefaultRouter()
router.register("reports", ReportViewSet, basename="report")
router.register("appeals", ReportAppealViewSet, basename="appeal")
router.register("relations", UserRelationViewSet, basename="moderation-relation")

urlpatterns = router.urls
