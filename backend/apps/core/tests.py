from django.test import TestCase
from rest_framework.test import APIClient
from .models import InstanceSettings

class InstanceSettingsTests(TestCase):
    def setUp(self):
        from django.core.cache import cache
        cache.clear()
        self.client = APIClient()
        self.instance = InstanceSettings.current()

    def test_external_api_can_be_disabled_without_disabling_first_party_api(self):
        self.instance.external_api_enabled = False
        self.instance.save()
        external = self.client.get("/api/v1/external/worlds/")
        first_party = self.client.get("/api/v1/worlds/")
        federation = self.client.get("/federation/nodeinfo/2.0/")
        self.assertEqual(external.status_code, 503)
        self.assertEqual(first_party.status_code, 200)
        self.assertEqual(federation.status_code, 200)

    def test_api_docs_are_private_by_default(self):
        response = self.client.get("/api/schema/")
        self.assertEqual(response.status_code, 403)
        self.instance.api_docs_public = True
        self.instance.save()
        response = self.client.get("/api/schema/")
        self.assertEqual(response.status_code, 200)

    def test_health_endpoint_is_public(self):
        response = self.client.get("/api/v1/health/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["status"], "ok")

    def test_staff_can_update_instance_api_settings(self):
        from django.contrib.auth import get_user_model
        admin = get_user_model().objects.create_user(
            username="owner", email="owner@example.test", handle="owner", password="a-long-test-password", is_staff=True
        )
        self.client.force_authenticate(admin)
        response = self.client.patch("/api/v1/instance/settings/", {"external_api_enabled": False, "api_docs_public": True, "require_email_verification": True}, format="json")
        self.assertEqual(response.status_code, 200)
        self.instance.refresh_from_db()
        self.assertFalse(self.instance.external_api_enabled)
        self.assertTrue(self.instance.api_docs_public)
        self.assertTrue(self.instance.require_email_verification)

    def test_signup_email_verification_is_disabled_by_default(self):
        self.assertFalse(self.instance.require_email_verification)

    def test_registration_creates_a_user_with_a_hashed_password(self):
        response = self.client.post("/api/v1/auth/register/", {
            "username": "new-person", "email": "new@example.test", "handle": "newperson",
            "display_name": "New Person", "password": "A-safe-long-password-2026",
        }, format="json")
        self.assertEqual(response.status_code, 201)
        from django.contrib.auth import get_user_model
        user = get_user_model().objects.get(email="new@example.test")
        self.assertTrue(user.check_password("A-safe-long-password-2026"))
        self.assertFalse(user.is_staff)
        self.assertFalse(user.is_superuser)

    def test_jwt_login_and_current_profile(self):
        from django.contrib.auth import get_user_model
        user = get_user_model().objects.create_user(
            username="jwt-user", email="jwt@example.test", handle="jwtuser", password="a-long-test-password",
        )
        token_response = self.client.post("/api/v1/auth/token/", {"email": user.email, "password": "a-long-test-password"}, format="json")
        self.assertEqual(token_response.status_code, 200)
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {token_response.data['access']}")
        profile_response = self.client.get("/api/v1/auth/me/")
        self.assertEqual(profile_response.status_code, 200)
        self.assertEqual(profile_response.data["handle"], "jwtuser")

    def test_user_can_update_their_own_profile(self):
        from django.contrib.auth import get_user_model
        user = get_user_model().objects.create_user(
            username="profile-user", email="profile@example.test", handle="profileuser",
            password="a-long-test-password",
        )
        self.client.force_authenticate(user)
        response = self.client.patch("/api/v1/auth/me/", {"display_name": "Profile Updated", "bio": "A real profile."}, format="json")
        self.assertEqual(response.status_code, 200)
        user.refresh_from_db()
        self.assertEqual(user.display_name, "Profile Updated")
        self.assertEqual(user.bio, "A real profile.")

    def test_world_creation_assigns_owner_membership(self):
        from django.contrib.auth import get_user_model
        user = get_user_model().objects.create_user(username="world-owner", email="world@example.test", handle="worldowner", password="a-long-test-password")
        self.client.force_authenticate(user)
        response = self.client.post("/api/v1/worlds/", {"name": "A Tiny Garden", "description": "A place to grow ideas."}, format="json")
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.data["member_count"], 1)

    def test_post_like_is_a_toggle(self):
        from django.contrib.auth import get_user_model
        from apps.publishing.models import Post
        user = get_user_model().objects.create_user(username="post-owner", email="post@example.test", handle="postowner", password="a-long-test-password")
        post = Post.objects.create(author=user, body="A preview post.")
        self.client.force_authenticate(user)
        first = self.client.post(f"/api/v1/posts/{post.pk}/like/")
        second = self.client.post(f"/api/v1/posts/{post.pk}/like/")
        self.assertEqual(first.data, {"liked": True, "like_count": 1})
        self.assertEqual(second.data, {"liked": False, "like_count": 0})

    def test_maintenance_mode_keeps_health_and_staff_access_available(self):
        self.instance.maintenance_mode = True
        self.instance.save()
        self.assertEqual(self.client.get("/api/v1/worlds/").status_code, 503)
        self.assertEqual(self.client.get("/api/v1/health/").status_code, 200)
        self.assertEqual(self.client.get("/api/v1/instance/settings/").status_code, 401)
        from django.contrib.auth import get_user_model
        admin = get_user_model().objects.create_user(
            username="maintenance-admin", email="maintenance@example.test", handle="maintenanceadmin",
            password="a-long-test-password", is_staff=True,
        )
        self.client.force_authenticate(admin)
        self.assertEqual(self.client.get("/api/v1/instance/settings/").status_code, 200)

    def test_maintenance_mode_allows_admin_jwt_but_blocks_regular_user_apis(self):
        from django.contrib.auth import get_user_model
        admin = get_user_model().objects.create_user(
            username="jwt-maintenance-admin", email="jwt-maintenance@example.test",
            handle="jwtmaintenance", password="a-long-test-password", is_staff=True,
        )
        member = get_user_model().objects.create_user(
            username="jwt-maintenance-member", email="jwt-member@example.test",
            handle="jwtmember", password="a-long-test-password",
        )
        self.instance.maintenance_mode = True
        self.instance.save()

        from unittest.mock import patch
        with patch("apps.accounts.views.AuthThrottle.allow_request", return_value=True):
            login = self.client.post("/api/v1/auth/token/", {
                "email": admin.email, "password": "a-long-test-password",
            }, format="json")
        self.assertEqual(login.status_code, 200)
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {login.data['access']}")
        self.assertEqual(self.client.get("/api/v1/auth/me/").status_code, 200)
        self.assertTrue(self.client.get("/api/v1/auth/me/").data["is_staff"])
        self.assertEqual(self.client.get("/api/v1/control-center/overview/").status_code, 200)

        from rest_framework_simplejwt.tokens import AccessToken
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {AccessToken.for_user(member)}")
        self.assertEqual(self.client.get("/api/v1/auth/me/").status_code, 200)
        self.assertFalse(self.client.get("/api/v1/auth/me/").data["is_staff"])
        self.assertEqual(self.client.get("/api/v1/worlds/").status_code, 503)
        self.assertEqual(self.client.patch("/api/v1/auth/me/", {"display_name": "Blocked"}, format="json").status_code, 503)


class PersistentUserSystemsTests(TestCase):
    def setUp(self):
        from django.contrib.auth import get_user_model
        self.user = get_user_model().objects.create_user(username="studio-user", email="studio@example.test", handle="studiouser", password="a-long-test-password")
        self.other = get_user_model().objects.create_user(username="studio-other", email="other@example.test", handle="studioother", password="a-long-test-password")
        self.client = APIClient()
        self.client.force_authenticate(self.user)

    def test_studio_settings_are_persisted_per_account(self):
        elements = [{"id": "intro-title", "type": "heading", "content": "A page of my own", "align": "left", "size": "large", "level": 2}, {"id": "intro-link", "type": "button", "content": "Read more", "url": "https://example.test/notes", "align": "left", "size": "medium"}]
        payload = {"title": "My corner", "subtitle": "Notes from the coast", "about": "A short introduction.", "custom_css": ".studio-site-hero h1 { font-size: 4rem; }", "accent": "clay", "sections": ["about", "writing", "posts"], "elements": elements, "links": [{"label": "Website", "url": "https://example.test"}], "visibility": "private"}
        response = self.client.patch("/api/v1/studio/site/", payload, format="json")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["subtitle"], "Notes from the coast")
        self.assertEqual(response.data["custom_css"], payload["custom_css"])
        self.assertEqual(response.data["links"], payload["links"])
        self.assertEqual(response.data["elements"], elements)
        persisted = self.client.get("/api/v1/studio/site/")
        self.assertEqual(persisted.status_code, 200)
        self.assertEqual(persisted.data["elements"], elements)
        self.assertEqual([item["id"] for item in persisted.data["elements"]], ["intro-title", "intro-link"])
        self.client.force_authenticate(self.other)
        other_response = self.client.get("/api/v1/studio/site/")
        self.assertEqual(other_response.status_code, 200)
        self.assertEqual(other_response.data["title"], "Untitled site")

    def test_studio_requires_authentication_and_validates_sections_and_links(self):
        self.client.force_authenticate(user=None)
        self.assertEqual(self.client.get("/api/v1/studio/site/").status_code, 401)
        self.client.force_authenticate(self.user)
        invalid_sections = self.client.patch("/api/v1/studio/site/", {"sections": ["scripts"]}, format="json")
        invalid_links = self.client.patch("/api/v1/studio/site/", {"links": [{"label": "Bad", "url": "javascript:alert(1)"}]}, format="json")
        unsafe_css = self.client.patch("/api/v1/studio/site/", {"custom_css": "body { background-image: url(http://evil.test/x); }"}, format="json")
        unsafe_element_url = self.client.patch("/api/v1/studio/site/", {"elements": [{"id": "bad-image", "type": "image", "content": "", "url": "javascript:alert(1)", "alt": ""}]}, format="json")
        duplicate_element_id = self.client.patch("/api/v1/studio/site/", {"elements": [{"id": "same", "type": "text", "content": "One"}, {"id": "same", "type": "text", "content": "Two"}]}, format="json")
        invalid_element_type = self.client.patch("/api/v1/studio/site/", {"elements": [{"id": "bad-type", "type": ["text"], "content": "Nope"}]}, format="json")
        invalid_element_alignment = self.client.patch("/api/v1/studio/site/", {"elements": [{"id": "bad-align", "type": "text", "content": "Nope", "align": []}]}, format="json")
        invalid_heading_level = self.client.patch("/api/v1/studio/site/", {"elements": [{"id": "bad-level", "type": "heading", "content": "Nope", "level": True}]}, format="json")
        malformed_element_url = self.client.patch("/api/v1/studio/site/", {"elements": [{"id": "bad-url", "type": "button", "content": "Nope", "url": "http://[::1"}]}, format="json")
        self.assertEqual(invalid_sections.status_code, 400)
        self.assertEqual(invalid_links.status_code, 400)
        self.assertEqual(unsafe_css.status_code, 400)
        self.assertEqual(unsafe_element_url.status_code, 400)
        self.assertEqual(duplicate_element_id.status_code, 400)
        self.assertEqual(invalid_element_type.status_code, 400)
        self.assertEqual(invalid_element_alignment.status_code, 400)
        self.assertEqual(invalid_heading_level.status_code, 400)
        self.assertEqual(malformed_element_url.status_code, 400)

    def test_studio_content_preview_includes_only_public_published_content(self):
        from apps.core.models import StudioSite
        from apps.publishing.models import BlogArticle, Post, Moment
        from django.core.files.uploadedfile import SimpleUploadedFile
        StudioSite.objects.create(owner=self.user, title="Creator home")
        BlogArticle.objects.create(author=self.user, title="Published story", slug="published-story", body="Full story", status=BlogArticle.Status.PUBLISHED)
        BlogArticle.objects.create(author=self.user, title="Private draft", slug="private-draft", body="Draft", status=BlogArticle.Status.DRAFT)
        Post.objects.create(author=self.user, body="Public note")
        Post.objects.create(author=self.user, body="Private note", visibility=Post.Visibility.PRIVATE)
        Moment.objects.create(author=self.user, media=SimpleUploadedFile("public.jpg", b"public", content_type="image/jpeg"), caption="Public moment")
        Moment.objects.create(author=self.user, media=SimpleUploadedFile("private.jpg", b"private", content_type="image/jpeg"), caption="Private moment", visibility=Moment.Visibility.PRIVATE)
        response = self.client.get("/api/v1/studio/site/")
        self.assertEqual([item["title"] for item in response.data["articles"]], ["Published story"])
        self.assertEqual([item["body"] for item in response.data["posts"]], ["Public note"])
        self.assertEqual([item["caption"] for item in response.data["moments"]], ["Public moment"])

    def test_user_can_only_read_and_mark_their_own_notifications(self):
        from .models import Notification
        from apps.moderation.models import UserRelation
        from django.utils import timezone
        notification = Notification.objects.create(recipient=self.user, actor=self.other, kind="follow", message="Someone followed you")
        foreign = Notification.objects.create(recipient=self.other, actor=self.user, kind="follow", message="Private notification")
        self.assertEqual(self.client.get("/api/v1/notifications/").data["count"], 1)
        self.assertEqual(self.client.post(f"/api/v1/notifications/{foreign.pk}/read/").status_code, 404)
        self.assertEqual(self.client.post(f"/api/v1/notifications/{notification.pk}/read/").status_code, 200)
        notification.refresh_from_db()
        self.assertIsNotNone(notification.read_at)
        self.assertLessEqual(notification.read_at, timezone.now())

    def test_notifications_from_either_side_of_a_block_are_hidden(self):
        from .models import Notification
        from apps.moderation.models import UserRelation
        Notification.objects.create(recipient=self.user, actor=self.other, kind="follow", message="Before block")
        UserRelation.objects.create(owner=self.other, target=self.user, kind=UserRelation.Kind.BLOCK)
        self.assertEqual(self.client.get("/api/v1/notifications/").data["count"], 0)

    def test_public_studio_site_is_available_without_sign_in_and_exposes_only_public_fields(self):
        from .models import StudioSite
        site = StudioSite.objects.create(
            owner=self.user,
            title="A public corner",
            accent="olive",
            sections=["about", "writing"],
            elements=[
                {"id": "public-title", "type": "heading", "content": "A page built from blocks", "align": "left", "size": "large", "level": 2},
                {"id": "public-copy", "type": "text", "content": "The next element stays in order.", "align": "left", "size": "medium"},
            ],
            visibility=StudioSite.Visibility.PUBLIC,
        )
        self.client.force_authenticate(user=None)
        response = self.client.get("/api/v1/studio/sites/studiouser/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["title"], "A public corner")
        self.assertEqual(response.data["accent"], "olive")
        self.assertEqual(response.data["sections"], ["about", "writing"])
        self.assertEqual(response.data["elements"][0]["content"], "A page built from blocks")
        self.assertEqual([item["id"] for item in response.data["elements"]], ["public-title", "public-copy"])
        self.assertEqual(response.data["owner"]["handle"], "studiouser")
        self.assertIn("articles", response.data)
        self.assertIn("posts", response.data)
        self.assertIn("moments", response.data)
        self.assertNotIn("email", response.data)
        self.assertNotIn("id", response.data["owner"])
        self.assertIn("updated_at", response.data)

    def test_private_studio_site_is_hidden_from_visitors_and_other_accounts(self):
        from .models import StudioSite
        StudioSite.objects.create(owner=self.user, title="Private corner", visibility=StudioSite.Visibility.PRIVATE)
        self.client.force_authenticate(user=None)
        self.assertEqual(self.client.get("/api/v1/studio/sites/studiouser/").status_code, 404)
        self.client.force_authenticate(self.other)
        self.assertEqual(self.client.get("/api/v1/studio/sites/studiouser/").status_code, 404)

    def test_missing_studio_site_returns_not_found_without_creating_one(self):
        self.client.force_authenticate(user=None)
        self.assertEqual(self.client.get("/api/v1/studio/sites/studiouser/").status_code, 404)

    def test_studio_pages_support_private_drafts_and_publication(self):
        payload = {
            "title": "Field Notes",
            "description": "A collection of observations.",
            "content": [{"id": "intro", "type": "heading", "text": "Field notes", "level": 2}, {"id": "copy", "type": "paragraph", "text": "A first entry."}],
        }
        created = self.client.post("/api/v1/studio/pages/", payload, format="json")
        self.assertEqual(created.status_code, 201)
        self.assertEqual(created.data["slug"], "field-notes")
        self.assertEqual(created.data["status"], "draft")
        self.assertIsNone(created.data["published_at"])

        self.client.force_authenticate(user=None)
        self.assertEqual(self.client.get("/api/v1/studio/pages/").status_code, 200)
        self.assertEqual(self.client.get("/api/v1/studio/pages/").data["count"], 0)
        self.assertEqual(self.client.get("/api/v1/studio/pages/studiouser/field-notes/").status_code, 404)

        self.client.force_authenticate(self.other)
        self.assertEqual(self.client.get("/api/v1/studio/pages/").status_code, 200)
        self.assertEqual(self.client.get("/api/v1/studio/pages/field-notes/").status_code, 404)

        self.client.force_authenticate(self.user)
        published = self.client.patch("/api/v1/studio/pages/field-notes/", {"status": "published", "visibility": "public"}, format="json")
        self.assertEqual(published.status_code, 200)
        self.assertIsNotNone(published.data["published_at"])
        self.client.force_authenticate(user=None)
        public = self.client.get("/api/v1/studio/pages/studiouser/field-notes/")
        self.assertEqual(public.status_code, 200)
        self.assertEqual(public.data["content"][1]["text"], "A first entry.")

    def test_studio_pages_reject_unsafe_blocks_and_foreign_updates(self):
        created = self.client.post("/api/v1/studio/pages/", {"title": "Safe page"}, format="json")
        self.assertEqual(created.status_code, 201)
        unsafe = self.client.patch("/api/v1/studio/pages/safe-page/", {"content": [{"id": "bad", "type": "image", "text": "", "url": "javascript:alert(1)"}]}, format="json")
        self.assertEqual(unsafe.status_code, 400)
        self.client.force_authenticate(self.other)
        self.assertEqual(self.client.patch("/api/v1/studio/pages/safe-page/", {"title": "Hijacked"}, format="json").status_code, 404)

    def test_studio_asset_library_is_private_and_validates_uploads(self):
        from django.core.files.uploadedfile import SimpleUploadedFile
        upload = SimpleUploadedFile("cover.png", b"png-data", content_type="image/png")
        created = self.client.post("/api/v1/studio/assets/", {"file": upload, "alt_text": "A cover image"}, format="multipart")
        self.assertEqual(created.status_code, 201)
        self.assertEqual(created.data["media_type"], "image")
        self.assertEqual(created.data["name"], "cover.png")
        self.assertIn("url", created.data)
        self.client.force_authenticate(self.other)
        self.assertEqual(self.client.get("/api/v1/studio/assets/").data["count"], 0)
        self.assertEqual(self.client.delete(f"/api/v1/studio/assets/{created.data['id']}/").status_code, 404)
        invalid = SimpleUploadedFile("script.js", b"alert(1)", content_type="application/javascript")
        self.assertEqual(self.client.post("/api/v1/studio/assets/", {"file": invalid}, format="multipart").status_code, 400)

