from unittest.mock import patch
import base64
import hashlib
import json
from datetime import datetime, timezone
from email.utils import format_datetime
from django.contrib.auth import get_user_model
from django.test import SimpleTestCase, TestCase, override_settings
from rest_framework.test import APIClient
from .security import validate_remote_url
from .models import RemoteInstance, RemoteFollow


class FederationSSRFGuardTests(SimpleTestCase):
    @patch("apps.federation.security.socket.getaddrinfo")
    def test_rejects_private_dns_results(self, resolve):
        resolve.return_value = [(None, None, None, None, ("127.0.0.1", 443))]
        with self.assertRaises(ValueError):
            validate_remote_url("https://example.test/inbox")

    def test_rejects_non_https_destinations(self):
        with self.assertRaises(ValueError):
            validate_remote_url("http://example.com/inbox")

    def test_rejects_non_standard_ports(self):
        with self.assertRaises(ValueError):
            validate_remote_url("https://example.com:8443/inbox")

    @patch("apps.federation.security.socket.getaddrinfo")
    def test_accepts_public_dns_and_returns_pinned_address(self, resolve):
        resolve.return_value = [(None, None, None, None, ("93.184.216.34", 443))]
        parsed, address = validate_remote_url("https://example.com/inbox")
        self.assertEqual(parsed.hostname, "example.com")
        self.assertEqual(address, "93.184.216.34")


class ActivityPubSurfaceTests(TestCase):
    def setUp(self):
        User = get_user_model()
        self.alice = User.objects.create_user(username="federation-alice", email="federation-alice@example.test", handle="federalice", password="a-long-test-password")
        self.bob = User.objects.create_user(username="federation-bob", email="federation-bob@example.test", handle="federbob", password="a-long-test-password")
        self.client = APIClient()

    @override_settings(ACTIVITYPUB_PUBLIC_KEY="configured-public-key")
    def test_nodeinfo_advertises_the_limited_activitypub_protocol_when_keyed(self):
        response = self.client.get("/federation/nodeinfo/2.0/")
        self.assertEqual(response.status_code, 200)
        self.assertIn("activitypub", response.data["protocols"])

    def test_actor_document_is_public_and_identifies_its_inbox_and_outbox(self):
        response = self.client.get("/federation/users/federalice/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["type"], "Person")
        self.assertTrue(response.data["inbox"].endswith("/inbox/"))
        self.assertTrue(response.data["outbox"].endswith("/outbox/"))

    def test_local_follow_and_undo_are_recorded_but_kept_out_of_the_public_outbox(self):
        self.client.force_authenticate(self.alice)
        created = self.client.post("/api/v1/follows/", {"following": self.bob.pk}, format="json")
        self.assertEqual(created.status_code, 201)
        # Follow/Undo activities are recorded but never published: they expose the social graph.
        outbox = self.client.get("/federation/users/federalice/outbox/?page=true&cursor=0")
        self.assertEqual(outbox.data["orderedItems"], [])
        deleted = self.client.delete(f"/api/v1/follows/{created.data['id']}/")
        self.assertEqual(deleted.status_code, 204)
        collection = self.client.get("/federation/users/federalice/outbox/")
        self.assertEqual(collection.data["totalItems"], 0)
        from .models import Activity
        self.assertEqual(Activity.objects.filter(direction="out", activity_type__in=["Follow", "Undo"]).count(), 2)

    def test_outbox_uses_paginated_ordered_collection_pages(self):
        self.client.force_authenticate(self.alice)
        for index in range(23):
            activity_id = f"https://localhost/federation/activities/{index}"
            from .models import Activity
            Activity.objects.create(
                activity_id=activity_id,
                activity_type="Like",
                actor_uri="https://localhost/federation/users/federalice/",
                payload={"id": activity_id, "type": "Like"},
                direction="out",
            )
        collection = self.client.get("/federation/users/federalice/outbox/")
        self.assertEqual(collection.data["type"], "OrderedCollection")
        self.assertEqual(collection.data["totalItems"], 23)
        first = self.client.get("/federation/users/federalice/outbox/?page=true&cursor=0")
        self.assertEqual(first.data["type"], "OrderedCollectionPage")
        self.assertEqual(len(first.data["orderedItems"]), 20)
        self.assertIn("cursor=20", first.data["next"])
        second = self.client.get("/federation/users/federalice/outbox/?page=true&cursor=20")
        self.assertEqual(len(second.data["orderedItems"]), 3)

    def test_outbox_rejects_invalid_cursor(self):
        response = self.client.get("/federation/users/federalice/outbox/?page=true&cursor=-1")
        self.assertEqual(response.status_code, 400)

    def test_webfinger_only_returns_local_active_accounts(self):
        response = self.client.get("/.well-known/webfinger", {"resource": "acct:federalice@localhost"})
        self.assertEqual(response.status_code, 200)
        self.assertIn("federalice", response.data["links"][0]["href"])

    def test_nodeinfo_discovery_uses_the_standard_well_known_path(self):
        response = self.client.get("/.well-known/nodeinfo")
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.data["links"][0]["href"].endswith("/federation/nodeinfo/2.0/"))

    def test_inbox_verifies_signed_follow_and_deduplicates_activity(self):
        from cryptography.hazmat.primitives import hashes, serialization
        from cryptography.hazmat.primitives.asymmetric import padding, rsa
        private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        public_pem = private_key.public_key().public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo).decode()
        RemoteInstance.objects.create(domain="remote.example", public_key=public_pem)
        payload = {
            "@context": "https://www.w3.org/ns/activitystreams",
            "id": "https://remote.example/activities/follow-1",
            "type": "Follow",
            "actor": "https://remote.example/actors/remote-user",
            "object": "https://localhost/federation/users/federalice/",
        }
        body = json.dumps(payload).encode()
        date = format_datetime(datetime.now(timezone.utc), usegmt=True)
        digest = "SHA-256=" + base64.b64encode(hashlib.sha256(body).digest()).decode()
        path = "/federation/users/federalice/inbox/"
        canonical = f"(request-target): post {path}\nhost: testserver\ndate: {date}\ndigest: {digest}"
        signature = base64.b64encode(private_key.sign(canonical.encode(), padding.PKCS1v15(), hashes.SHA256())).decode()
        headers = {
            "HTTP_HOST": "testserver",
            "HTTP_DATE": date,
            "HTTP_DIGEST": digest,
            "HTTP_SIGNATURE": f'keyId="https://remote.example/actors/remote-user#main-key",algorithm="rsa-sha256",headers="(request-target) host date digest",signature="{signature}"',
        }
        response = self.client.post(path, data=body, content_type="application/activity+json", **headers)
        self.assertEqual(response.status_code, 202)
        remote_follow = RemoteFollow.objects.get(follow_activity_id=payload["id"])
        self.assertFalse(remote_follow.accepted)
        duplicate = self.client.post(path, data=body, content_type="application/activity+json", **headers)
        self.assertEqual(duplicate.status_code, 200)
        self.assertEqual(RemoteFollow.objects.filter(follow_activity_id=payload["id"]).count(), 1)

    def test_inbox_rejects_key_belonging_to_a_different_actor_on_same_domain(self):
        from cryptography.hazmat.primitives import hashes, serialization
        from cryptography.hazmat.primitives.asymmetric import padding, rsa
        private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        public_pem = private_key.public_key().public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo).decode()
        RemoteInstance.objects.create(domain="remote.example", public_key=public_pem)
        payload = {"id": "https://remote.example/activities/follow-2", "type": "Follow", "actor": "https://remote.example/actors/alice", "object": "https://localhost/federation/users/federalice/"}
        body = json.dumps(payload).encode()
        date = format_datetime(datetime.now(timezone.utc), usegmt=True)
        digest = "SHA-256=" + base64.b64encode(hashlib.sha256(body).digest()).decode()
        path = "/federation/users/federalice/inbox/"
        canonical = f"(request-target): post {path}\nhost: testserver\ndate: {date}\ndigest: {digest}"
        signature = base64.b64encode(private_key.sign(canonical.encode(), padding.PKCS1v15(), hashes.SHA256())).decode()
        response = self.client.post(path, data=body, content_type="application/activity+json", HTTP_HOST="testserver", HTTP_DATE=date, HTTP_DIGEST=digest, HTTP_SIGNATURE=f'keyId="https://remote.example/actors/bob#main-key",algorithm="rsa-sha256",headers="(request-target) host date digest",signature="{signature}"')
        self.assertEqual(response.status_code, 401)
