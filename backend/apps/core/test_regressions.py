from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase
from rest_framework.test import APIClient

User = get_user_model()
PASSWORD = "correct-horse-battery-1"


def make_user(handle, **extra):
    return User.objects.create_user(username=handle, email=f"{handle}@example.com", handle=handle, password=PASSWORD, **extra)


def client_for(user=None):
    client = APIClient(raise_request_exception=False)
    if user:
        client.force_authenticate(user)
    return client


class MessagingAuthorizationTests(TestCase):
    def setUp(self):
        from apps.messaging.models import Conversation, Message, Participant
        self.a, self.b, self.c, self.d = (make_user(n) for n in "abcd")
        self.conv, self.other = Conversation.objects.create(), Conversation.objects.create()
        for conv, users in ((self.conv, (self.a, self.b)), (self.other, (self.c, self.d))):
            for user in users:
                Participant.objects.create(conversation=conv, user=user)
        self.message = Message.objects.create(conversation=self.conv, sender=self.a, body="original")

    def test_only_the_sender_can_edit_or_delete_a_message(self):
        self.assertEqual(client_for(self.b).patch(f"/api/v1/messages/{self.message.pk}/", {"body": "x"}, format="json").status_code, 403)
        self.assertEqual(client_for(self.b).delete(f"/api/v1/messages/{self.message.pk}/").status_code, 403)
        edited = client_for(self.a).patch(f"/api/v1/messages/{self.message.pk}/", {"body": "fixed"}, format="json")
        self.assertEqual(edited.status_code, 200)
        self.assertIsNotNone(edited.data["edited_at"])

    def test_messages_cannot_be_moved_between_conversations(self):
        response = client_for(self.a).patch(f"/api/v1/messages/{self.message.pk}/", {"conversation": self.other.pk}, format="json")
        self.assertEqual(response.status_code, 400)

    def test_participants_cannot_delete_a_conversation(self):
        self.assertEqual(client_for(self.b).delete(f"/api/v1/conversations/{self.conv.pk}/").status_code, 405)

    def test_messages_can_be_filtered_by_conversation(self):
        listing = client_for(self.a).get(f"/api/v1/messages/?conversation={self.conv.pk}").json()
        self.assertEqual([m["id"] for m in listing["results"]], [self.message.pk])

    def test_attachments_must_match_declared_type_and_extension(self):
        bad = SimpleUploadedFile("evil.html", b"<script>alert(1)</script>", content_type="text/plain")
        response = client_for(self.a).post("/api/v1/messages/", {"conversation": self.conv.pk, "attachment": bad}, format="multipart")
        self.assertEqual(response.status_code, 400)


class AccountSecurityTests(TestCase):
    def test_second_reset_request_cannot_steal_the_approval(self):
        from apps.accounts.models import PasswordResetRequest
        victim, admin = make_user("victim"), make_user("admin", is_staff=True)
        anon = client_for()
        first = anon.post("/api/v1/auth/password-reset/", {"email": victim.email}, format="json").json()["request_token"]
        second = anon.post("/api/v1/auth/password-reset/", {"email": victim.email}, format="json").json()["request_token"]
        pk = PasswordResetRequest.objects.get(user=victim).pk
        client_for(admin).post(f"/api/v1/control-center/verifications/{pk}/", {"decision": "approve"}, format="json")
        self.assertEqual(anon.post("/api/v1/auth/password-reset/status/", {"request_token": first}, format="json").json()["status"], "approved")
        self.assertEqual(anon.post("/api/v1/auth/password-reset/status/", {"request_token": second}, format="json").json()["status"], "pending")

    def test_email_addresses_are_case_insensitive(self):
        base = {"password": PASSWORD}
        first = client_for().post("/api/v1/auth/register/", {**base, "email": "Foo@Example.com", "username": "u1", "handle": "h1"}, format="json")
        second = client_for().post("/api/v1/auth/register/", {**base, "email": "foo@example.com", "username": "u2", "handle": "h2"}, format="json")
        self.assertEqual((first.status_code, second.status_code), (201, 400))
        login = APIClient().post("/api/v1/auth/token/", {"email": "FOO@example.com", "password": PASSWORD}, format="json")
        self.assertEqual(login.status_code, 200)


class PublishingTests(TestCase):
    def test_reply_audience_cannot_be_widened_after_creation(self):
        from apps.publishing.models import Post
        author = make_user("pa")
        parent = Post.objects.create(author=author, body="secret", visibility="private")
        reply = client_for(author).post("/api/v1/posts/", {"body": "reply", "reply_to": parent.pk}, format="json").json()
        response = client_for(author).patch(f"/api/v1/posts/{reply['id']}/", {"visibility": "public"}, format="json")
        self.assertEqual(response.status_code, 400)

    def test_external_api_hides_posts_in_private_worlds(self):
        from apps.communities.models import World
        from apps.publishing.models import Post
        author = make_user("wa")
        world = World.objects.create(name="Secret", description="d", owner=author, visibility="private")
        Post.objects.create(author=author, body="hidden", visibility="public", world=world)
        self.assertEqual(client_for().get("/api/v1/external/posts/").json()["count"], 0)

    def test_shared_article_slugs_do_not_break_lookup_and_duplicates_are_rejected(self):
        a, b = make_user("sa"), make_user("sb")
        for user in (a, b):
            created = client_for(user).post("/api/v1/blogs/", {"title": "Hello", "slug": "hello", "body": "x", "status": "published"}, format="json")
            self.assertEqual(created.status_code, 201)
        self.assertEqual(client_for().get("/api/v1/blogs/hello/").status_code, 200)
        self.assertEqual(client_for(a).post("/api/v1/blogs/", {"title": "Again", "slug": "hello", "body": "x"}, format="json").status_code, 400)

    def test_moment_upload_must_be_a_real_image_with_a_matching_extension(self):
        user = make_user("up")
        evil = SimpleUploadedFile("evil.html", b"<script>alert(1)</script>", content_type="image/png")
        self.assertEqual(client_for(user).post("/api/v1/moments/", {"media": evil}, format="multipart").status_code, 400)

    def test_scheduled_articles_publish_at_their_scheduled_time(self):
        from django.utils import timezone
        from apps.publishing.models import BlogArticle
        from apps.publishing.tasks import publish_due_articles
        author = make_user("sched")
        when = timezone.now() - timezone.timedelta(minutes=5)
        article = BlogArticle.objects.create(author=author, title="T", body="b", status="scheduled", scheduled_at=when)
        publish_due_articles()
        article.refresh_from_db()
        self.assertEqual((article.status, article.published_at, article.scheduled_at), ("published", when, None))


class CommunityAndFederationTests(TestCase):
    def test_world_slug_collisions_are_validation_errors(self):
        a, b = make_user("wa"), make_user("wb")
        self.assertEqual(client_for(a).post("/api/v1/worlds/", {"name": "One", "slug": "same", "description": "d"}, format="json").status_code, 201)
        self.assertEqual(client_for(b).post("/api/v1/worlds/", {"name": "Two", "slug": "same", "description": "d"}, format="json").status_code, 400)

    def test_non_numeric_answer_ids_are_rejected_cleanly(self):
        from apps.communities.models import Question
        author = make_user("qa")
        question = Question.objects.create(author=author, title="t")
        response = client_for(author).post(f"/api/v1/questions/{question.pk}/accept-answer/", {"answer": "abc"}, format="json")
        self.assertEqual(response.status_code, 400)

    def test_members_can_start_discussions_but_not_channels(self):
        from apps.communities.models import Membership, World
        owner, member = make_user("own"), make_user("mem")
        world = World.objects.create(name="W", description="d", owner=owner)
        Membership.objects.create(world=world, user=owner, role="owner")
        Membership.objects.create(world=world, user=member)
        self.assertEqual(client_for(member).post("/api/v1/discussions/", {"world": world.pk, "title": "Hi", "body": "b"}, format="json").status_code, 201)
        self.assertEqual(client_for(member).post("/api/v1/channels/", {"world": world.pk, "name": "x"}, format="json").status_code, 403)

    def test_follow_requests_for_private_accounts_can_be_accepted(self):
        a, private = make_user("fa"), make_user("priv", is_discoverable=False)
        created = client_for(a).post("/api/v1/follows/", {"following": private.pk}, format="json")
        self.assertEqual(created.status_code, 201)
        self.assertFalse(created.json()["accepted"])
        self.assertEqual(client_for(a).post("/api/v1/follows/", {"following": private.pk}, format="json").status_code, 400)
        pending = client_for(private).get("/api/v1/follows/requests/").json()
        self.assertEqual(len(pending), 1)
        self.assertEqual(client_for(private).post(f"/api/v1/follows/{pending[0]['id']}/accept/").status_code, 200)
        self.assertTrue(client_for(private).get("/api/v1/profiles/fa/").status_code in (200, 404))

    def test_studio_editor_never_publishes_a_site_and_private_users_stay_hidden(self):
        user, hidden = make_user("stu"), make_user("hidden", is_discoverable=False)
        client_for(user).get("/api/v1/studio/site/")
        self.assertEqual(client_for().get("/api/v1/studio/sites/stu/").status_code, 404)
        client_for(hidden).patch("/api/v1/studio/site/", {"visibility": "public"}, format="json")
        self.assertEqual(client_for().get("/api/v1/studio/sites/hidden/").status_code, 404)
        self.assertEqual(client_for().get("/federation/users/hidden/").status_code, 404)


class ThrottleTests(TestCase):
    def test_oauth_clients_do_not_share_the_user_throttle_bucket(self):
        from apps.oauth2.authentication import OAuthClientPrincipal
        from apps.oauth2.models import OAuthApplication
        from apps.oauth2.throttling import OAuthAwareUserRateThrottle
        owner = make_user("own")
        app = OAuthApplication.objects.create(owner=owner, name="a", client_id="a", client_secret_hash="x")
        request = type("R", (), {"user": OAuthClientPrincipal(app), "META": {}})()
        self.assertIsNone(OAuthAwareUserRateThrottle().get_cache_key(request, None))

    def test_spoofed_forwarded_for_prefixes_share_one_bucket(self):
        from rest_framework.request import Request
        from rest_framework.test import APIRequestFactory
        from apps.accounts.views import AuthThrottle
        factory = APIRequestFactory()
        idents = {AuthThrottle().get_ident(Request(factory.post("/x", HTTP_X_FORWARDED_FOR=f"{fake}, 10.0.0.9", REMOTE_ADDR="172.18.0.2"))) for fake in ("1.1.1.1", "2.2.2.2", "3.3.3.3")}
        self.assertEqual(len(idents), 1)


class LocalMediaServingTests(TestCase):
    """Uploaded Moment media is returned as http://<host>/media/... and must resolve in local dev."""

    def test_local_media_is_served_in_debug(self):
        import tempfile
        from pathlib import Path
        from django.test import override_settings
        from config.urls import media_urlpatterns
        with tempfile.TemporaryDirectory() as root, override_settings(DEBUG=True, MEDIA_ROOT=root, MEDIA_URL="media/"):
            (Path(root) / "moments").mkdir()
            (Path(root) / "moments" / "logo.png").write_bytes(b"png-bytes")
            patterns = media_urlpatterns()
            self.assertTrue(patterns, "no route serves MEDIA_URL")
            match = patterns[0].resolve("media/moments/logo.png")
            self.assertIsNotNone(match)

    def test_media_not_served_by_django_outside_debug(self):
        from django.test import override_settings
        from config.urls import media_urlpatterns
        with override_settings(DEBUG=False):
            self.assertEqual(media_urlpatterns(), [])


class RandomUploadNameTests(TestCase):
    def test_name_is_random_keeps_folder_and_safe_extension(self):
        from apps.core.uploads import RandomUploadPath
        path = RandomUploadPath("moments")
        first, second = path(None, "My Holiday (1).PNG"), path(None, "My Holiday (1).PNG")
        self.assertNotEqual(first, second)
        for result in (first, second):
            self.assertRegex(result, r"^moments/[0-9a-f]{32}\.png$")
            self.assertNotIn("holiday", result.lower())

    def test_hostile_extension_is_dropped(self):
        from apps.core.uploads import RandomUploadPath
        self.assertRegex(RandomUploadPath("x")(None, "../../evil.p/h p"), r"^x/[0-9a-f]{32}$")

    def test_every_upload_field_uses_random_names(self):
        from django.apps import apps
        from django.db import models
        from apps.core.uploads import RandomUploadPath
        for model in apps.get_models():
            for field in model._meta.get_fields():
                if isinstance(field, models.FileField):
                    self.assertIsInstance(field.upload_to, RandomUploadPath, f"{model.__name__}.{field.name}")

    def test_moment_upload_is_stored_under_random_name(self):
        from apps.publishing.models import Moment
        user = make_user("renamer")
        png = b"\x89PNG\r\n\x1a\n" + b"0" * 32
        client = client_for(user)
        response = client.post("/api/v1/moments/", {"kind": "post", "caption": "hi", "media": SimpleUploadedFile("secret-name.png", png, content_type="image/png")}, format="multipart")
        self.assertEqual(response.status_code, 201, response.content)
        self.assertRegex(Moment.objects.get().media.name, r"^moments/[0-9a-f]{32}\.png$")
