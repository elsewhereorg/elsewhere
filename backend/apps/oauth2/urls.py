from django.urls import include, path
from rest_framework.routers import DefaultRouter
from .views import ClientCredentialsTokenView, OAuthApplicationViewSet

router = DefaultRouter()
router.register("applications", OAuthApplicationViewSet, basename="oauth-application")

urlpatterns = [path("token/", ClientCredentialsTokenView.as_view(), name="oauth-token"), path("", include(router.urls))]
