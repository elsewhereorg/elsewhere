from django.contrib.auth import get_user_model
from django.contrib.auth.hashers import make_password
from django.test import TestCase
from rest_framework.test import APIClient

from apps.core.models import InstanceSettings
from .models import OAuthApplication
from .serializers import OAuthApplicationSerializer


class OAuthClientTests(TestCase):
    def setUp(self):
        self.owner = get_user_model().objects.create_user(username="oauth-owner", email="oauth-owner@example.test", handle="oauthowner", password="a-long-test-password", is_staff=True)
        self.application = OAuthApplication.objects.create(owner=self.owner, name="Read client", client_id="client-123", client_secret_hash=make_password("secret-value"), scopes=["read"])
        self.client = APIClient()

    def test_client_credentials_issue_a_distinct_non_user_token(self):
        response = self.client.post("/api/v1/oauth/token/", {"grant_type": "client_credentials", "client_id": "client-123", "client_secret": "secret-value"}, format="json")
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.data["access_token"].startswith("oc_"))
        self.assertNotIn("owner", response.data["access_token"])

    def test_invalid_client_credentials_are_rejected(self):
        response = self.client.post("/api/v1/oauth/token/", {"grant_type": "client_credentials", "client_id": "client-123", "client_secret": "wrong"}, format="json")
        self.assertEqual(response.status_code, 401)

    def test_token_endpoint_requires_the_client_credentials_grant_and_rejects_unknown_parameters(self):
        payload = {"client_id": "client-123", "client_secret": "secret-value"}
        missing_grant = self.client.post("/api/v1/oauth/token/", payload, format="json")
        unsupported_grant = self.client.post("/api/v1/oauth/token/", {**payload, "grant_type": "password"}, format="json")
        unexpected_parameter = self.client.post("/api/v1/oauth/token/", {**payload, "grant_type": "client_credentials", "redirect_uri": "https://attacker.example/callback"}, format="json")
        self.assertEqual(missing_grant.status_code, 400)
        self.assertEqual(unsupported_grant.status_code, 400)
        self.assertEqual(unexpected_parameter.status_code, 400)

    def test_redirect_uris_must_be_well_formed_https_urls_without_credentials_or_fragments(self):
        invalid_values = [
            ["http://example.test/callback"],
            ["https://user:password@example.test/callback"],
            ["https://example.test/callback#fragment"],
            ["https://example.test:invalid/callback"],
            ["https://example.test/callback with spaces"],
            ["https://example.test/callback", "https://example.test/callback"],
        ]
        for redirect_uris in invalid_values:
            with self.subTest(redirect_uris=redirect_uris):
                serializer = OAuthApplicationSerializer(data={"name": "Redirect test", "redirect_uris": redirect_uris, "scopes": ["read"]})
                self.assertFalse(serializer.is_valid())

    def test_redirect_uris_accept_valid_https_urls_with_query_strings(self):
        redirect_uri = "https://example.test/oauth/callback?source=elsewhere"
        serializer = OAuthApplicationSerializer(data={"name": "Redirect test", "redirect_uris": [redirect_uri], "scopes": ["read"]})
        self.assertTrue(serializer.is_valid(), serializer.errors)
        self.assertEqual(serializer.validated_data["redirect_uris"], [redirect_uri])

    def test_application_registration_requires_instance_setting(self):
        self.client.force_authenticate(self.owner)
        response = self.client.post("/api/v1/oauth/applications/", {"name": "New client", "scopes": ["read"]}, format="json")
        self.assertEqual(response.status_code, 403)
        settings = InstanceSettings.current()
        settings.third_party_registration_enabled = True
        settings.save()
        response = self.client.post("/api/v1/oauth/applications/", {"name": "New client", "scopes": ["read"]}, format="json")
        self.assertEqual(response.status_code, 201)
        self.assertTrue(response.data["client_secret"])

    def test_client_token_cannot_impersonate_owner_or_write_first_party_data(self):
        from django.core import signing
        token = "oc_" + signing.dumps({"client_id": self.application.client_id, "scope": ["read"]}, salt="elsewhere.oauth-client")
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {token}")
        response = self.client.post("/api/v1/posts/", {"body": "must not post"}, format="json")
        self.assertEqual(response.status_code, 401)
        response = self.client.get("/api/v1/conversations/")
        self.assertEqual(response.status_code, 401)

    def test_client_token_stops_working_when_the_owner_account_is_deactivated(self):
        from django.core import signing
        token = "oc_" + signing.dumps({"client_id": self.application.client_id, "scope": ["read"]}, salt="elsewhere.oauth-client")
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {token}")
        self.assertEqual(self.client.get("/api/v1/external/worlds/").status_code, 200)
        self.owner.is_active = False
        self.owner.save(update_fields=["is_active"])
        self.assertEqual(self.client.get("/api/v1/external/worlds/").status_code, 401)

    def test_client_rate_limit_is_applied_per_application(self):
        from django.core import signing
        self.application.rate_limit_per_hour = 1
        self.application.save(update_fields=["rate_limit_per_hour"])
        other_application = OAuthApplication.objects.create(owner=self.owner, name="Other client", client_id="client-456", client_secret_hash=make_password("other-secret"), scopes=["read"], rate_limit_per_hour=1)
        token = "oc_" + signing.dumps({"client_id": self.application.client_id, "scope": ["read"]}, salt="elsewhere.oauth-client")
        other_token = "oc_" + signing.dumps({"client_id": other_application.client_id, "scope": ["read"]}, salt="elsewhere.oauth-client")
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {token}")
        first = self.client.get("/api/v1/external/worlds/")
        other_client = APIClient()
        other_client.credentials(HTTP_AUTHORIZATION=f"Bearer {other_token}")
        other_first = other_client.get("/api/v1/external/worlds/")
        second = self.client.get("/api/v1/external/worlds/")
        self.assertEqual(first.status_code, 200)
        self.assertEqual(other_first.status_code, 200)
        self.assertEqual(second.status_code, 429)
