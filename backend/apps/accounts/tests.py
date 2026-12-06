import re
from datetime import timedelta

from django.contrib.auth import get_user_model
from django.contrib.auth.tokens import default_token_generator
from django.core import mail
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from django.utils import timezone
from apps.core.models import InstanceSettings, Notification
from .models import PasswordResetRequest
from django.utils.encoding import force_bytes
from django.utils.http import urlsafe_base64_encode
from rest_framework.test import APIClient, APITestCase
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.tokens import RefreshToken

User = get_user_model()


@override_settings(
    EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend",
    DEFAULT_FROM_EMAIL="Elsewhere <no-reply@example.test>",
    FRONTEND_URL="https://elsewhere.example.test",
    AUTH_REFRESH_COOKIE_SECURE=True,
    PASSWORD_RESET_EMAIL_ENABLED=True,
)
class AccountLifecycleTests(APITestCase):
    def setUp(self):
        from django.core.cache import cache
        cache.clear()
        self.client = APIClient(enforce_csrf_checks=True)
        self.user = User.objects.create_user(
            email="member@example.test", username="member", handle="member",
            password="Strong-Unique-Password-987!", display_name="Member",
        )

    def csrf_header(self):
        response = self.client.get("/api/v1/auth/csrf/")
        self.assertEqual(response.status_code, 200)
        return {"HTTP_X_CSRFTOKEN": response.data["csrfToken"]}

    def test_registration_does_not_require_email_verification_by_default(self):
        response = self.client.post("/api/v1/auth/register/", {
            "email": "new@example.test", "username": "newmember", "handle": "newmember",
            "display_name": "New Member", "password": "Different-Unique-Password-246!",
        }, format="json")
        self.assertEqual(response.status_code, 201)
        user = User.objects.get(email="new@example.test")
        self.assertTrue(user.email_verified)
        self.assertEqual(len(mail.outbox), 0)

    def test_profile_cover_is_saved_and_exposed_on_public_profile_and_page(self):
        self.client.force_authenticate(self.user)
        invalid = SimpleUploadedFile("invalid.png", b"not an image", content_type="image/png")
        rejected = self.client.patch("/api/v1/auth/me/", {"cover": invalid}, format="multipart")
        self.assertEqual(rejected.status_code, 400)
        invalid_avatar = SimpleUploadedFile("invalid-avatar.png", b"not an image", content_type="image/png")
        rejected_avatar = self.client.patch("/api/v1/auth/me/", {"avatar": invalid_avatar}, format="multipart")
        self.assertEqual(rejected_avatar.status_code, 400)

        png_header = b"\x89PNG\r\n\x1a\n" + b"\x00\x00\x00\x00"
        valid = SimpleUploadedFile("cover.png", png_header, content_type="image/png")
        valid_avatar = SimpleUploadedFile("avatar.png", png_header, content_type="image/png")
        saved = self.client.patch("/api/v1/auth/me/", {"cover": valid, "avatar": valid_avatar}, format="multipart")
        self.assertEqual(saved.status_code, 200)
        self.assertRegex(saved.data["cover"], r"/media/profile-covers/[0-9a-f]{32}\.\w+$")
        self.assertRegex(saved.data["avatar"], r"/media/avatars/[0-9a-f]{32}\.\w+$")
        public_profile = self.client.get("/api/v1/profiles/member/")
        self.assertEqual(public_profile.status_code, 200)
        self.assertTrue(public_profile.data["cover"].endswith(saved.data["cover"]))
        self.assertTrue(public_profile.data["avatar"].endswith(saved.data["avatar"]))
        public_page = self.client.get("/api/v1/profiles/member/page/")
        self.assertEqual(public_page.status_code, 200)
        self.assertTrue(public_page.data["owner"]["cover"].endswith(saved.data["cover"]))

    def test_registration_sends_verification_only_when_admin_enables_it(self):
        instance = InstanceSettings.current()
        instance.require_email_verification = True
        instance.save()
        response = self.client.post("/api/v1/auth/register/", {
            "email": "verify@example.test", "username": "verify", "handle": "verify",
            "display_name": "Verify", "password": "Different-Unique-Password-246!",
        }, format="json")
        self.assertEqual(response.status_code, 201)
        user = User.objects.get(email="verify@example.test")
        self.assertFalse(user.email_verified)
        self.assertTrue(response.data["email_verification_required"])
        self.assertEqual(len(mail.outbox), 1)
        self.assertIn("verify-email?uid=", mail.outbox[0].body)

    def test_email_verification_marks_account_verified(self):
        uid = urlsafe_base64_encode(force_bytes(self.user.pk))
        from .tokens import email_verification_token
        token = email_verification_token.make_token(self.user)
        response = self.client.post("/api/v1/auth/verify-email/", {"uid": uid, "token": token}, format="json")
        self.assertEqual(response.status_code, 200)
        self.user.refresh_from_db()
        self.assertTrue(self.user.email_verified)

    def test_verification_and_reset_tokens_are_not_interchangeable(self):
        from .tokens import email_verification_token
        uid = urlsafe_base64_encode(force_bytes(self.user.pk))
        verification = email_verification_token.make_token(self.user)
        reset = default_token_generator.make_token(self.user)
        as_reset = self.client.post("/api/v1/auth/password-reset/confirm/", {"uid": uid, "token": verification, "password": "Another-Strong-Pass-123!"}, format="json")
        self.assertEqual(as_reset.status_code, 400)
        as_verify = self.client.post("/api/v1/auth/verify-email/", {"uid": uid, "token": reset}, format="json")
        self.assertEqual(as_verify.status_code, 400)

    def test_password_reset_requires_admin_approval_and_delivers_link_in_app(self):
        login = self.client.post("/api/v1/auth/token/", {
            "email": self.user.email, "password": "Strong-Unique-Password-987!",
        }, format="json", **self.csrf_header())
        old_refresh = login.cookies["elsewhere_refresh"].value
        response = self.client.post("/api/v1/auth/password-reset/", {"email": self.user.email}, format="json")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(mail.outbox), 0)
        request_token = response.data["request_token"]
        self.assertEqual(self.client.post("/api/v1/auth/password-reset/status/", {"request_token": request_token}, format="json").data, {"status": "pending"})
        reset_request = PasswordResetRequest.objects.get(user=self.user)
        self.assertEqual(reset_request.status, PasswordResetRequest.Status.PENDING)
        unknown = self.client.post("/api/v1/auth/password-reset/", {"email": "missing@example.test"}, format="json")
        self.assertEqual(unknown.data["detail"], response.data["detail"])
        self.assertEqual(self.client.post("/api/v1/auth/password-reset/status/", {"request_token": unknown.data["request_token"]}, format="json").data, {"status": "pending"})
        admin = User.objects.create_user(email="admin@example.test", username="admin", handle="admin", password="Admin-Unique-Password-123!", is_staff=True)
        self.client.force_authenticate(admin)
        approved = self.client.post(f"/api/v1/control-center/verifications/{reset_request.pk}/", {"decision": "approve"}, format="json")
        self.assertEqual(approved.status_code, 200)
        notification = Notification.objects.get(recipient=self.user, target_type="password_reset_approved")
        self.assertIn("approved", notification.message)
        status_response = self.client.post("/api/v1/auth/password-reset/status/", {"request_token": request_token}, format="json")
        # The requester is anonymous, so the poll learns only that it was approved; the link is emailed to the account.
        self.assertEqual(status_response.data, {"status": "approved"})
        self.assertEqual(len(mail.outbox), 1)
        self.assertEqual(mail.outbox[0].to, [self.user.email])
        link = re.search(r"reset-password\?uid=([^&\s]+)&token=(\S+)", mail.outbox[0].body)
        uid, token = link.group(1), link.group(2)
        response = self.client.post("/api/v1/auth/password-reset/confirm/", {
            "uid": uid, "token": token, "password": "Another-Unique-Password-864!",
        }, format="json")
        self.assertEqual(response.status_code, 200)
        self.user.refresh_from_db()
        self.assertTrue(self.user.check_password("Another-Unique-Password-864!"))
        reset_request.refresh_from_db()
        self.assertEqual(reset_request.status, PasswordResetRequest.Status.COMPLETED)
        self.assertEqual(self.client.post("/api/v1/auth/password-reset/status/", {"request_token": request_token}, format="json").data, {"status": "completed"})
        with self.assertRaises(TokenError):
            RefreshToken(old_refresh)

    def test_reset_credentials_reach_the_account_email_and_never_the_requester(self):
        # Someone who only knows the victim's address files the request and holds its request_token.
        attacker = APIClient()
        filed = attacker.post("/api/v1/auth/password-reset/", {"email": self.user.email}, format="json")
        reset_request = PasswordResetRequest.objects.get(user=self.user)
        admin = User.objects.create_user(email="gatekeeper@example.test", username="gatekeeper", handle="gatekeeper", password="Admin-Unique-Password-123!", is_staff=True)
        staff = APIClient()
        staff.force_authenticate(admin)
        approved = staff.post(f"/api/v1/control-center/verifications/{reset_request.pk}/", {"decision": "approve"}, format="json")
        self.assertEqual(approved.status_code, 200)
        self.assertTrue(approved.data["email_sent"])
        polled = attacker.post("/api/v1/auth/password-reset/status/", {"request_token": filed.data["request_token"]}, format="json")
        self.assertEqual(polled.data, {"status": "approved"})
        self.assertNotIn("token", str(polled.data))
        self.assertEqual([message.to for message in mail.outbox], [[self.user.email]])
        self.assertIn("https://elsewhere.example.test/reset-password?uid=", mail.outbox[0].body)

    @override_settings(PASSWORD_RESET_EMAIL_ENABLED=False)
    def test_without_email_only_the_approving_admin_receives_the_link(self):
        filed = APIClient().post("/api/v1/auth/password-reset/", {"email": self.user.email}, format="json")
        reset_request = PasswordResetRequest.objects.get(user=self.user)
        admin = User.objects.create_user(email="noemail@example.test", username="noemail", handle="noemail", password="Admin-Unique-Password-123!", is_staff=True)
        staff = APIClient()
        staff.force_authenticate(admin)
        approved = staff.post(f"/api/v1/control-center/verifications/{reset_request.pk}/", {"decision": "approve"}, format="json")
        self.assertFalse(approved.data["email_sent"])
        self.assertEqual(len(mail.outbox), 0)
        link = approved.data["reset_link"]
        self.assertTrue(link.startswith("https://elsewhere.example.test/reset-password?uid="))
        polled = APIClient().post("/api/v1/auth/password-reset/status/", {"request_token": filed.data["request_token"]}, format="json")
        self.assertEqual(polled.data, {"status": "approved"})
        found = re.search(r"uid=([^&]+)&token=(\S+)", link)
        done = APIClient().post("/api/v1/auth/password-reset/confirm/", {"uid": found.group(1), "token": found.group(2), "password": "Another-Unique-Password-864!"}, format="json")
        self.assertEqual(done.status_code, 200)

    def test_staff_accounts_need_a_superuser_and_nobody_approves_their_own_reset(self):
        staff_user = User.objects.create_user(email="staffer@example.test", username="staffer", handle="staffer", password="Admin-Unique-Password-123!", is_staff=True)
        reviewer = User.objects.create_user(email="plainstaff@example.test", username="plainstaff", handle="plainstaff", password="Admin-Unique-Password-123!", is_staff=True)
        superuser = User.objects.create_user(email="super@example.test", username="super", handle="super", password="Admin-Unique-Password-123!", is_staff=True, is_superuser=True)
        request_for_staff = PasswordResetRequest.objects.create(user=staff_user)
        own = PasswordResetRequest.objects.create(user=reviewer)
        staff = APIClient()
        staff.force_authenticate(reviewer)
        url = lambda item: f"/api/v1/control-center/verifications/{item.pk}/"
        self.assertEqual(staff.post(url(request_for_staff), {"decision": "approve"}, format="json").status_code, 403)
        self.assertEqual(staff.post(url(own), {"decision": "approve"}, format="json").status_code, 403)
        request_for_staff.refresh_from_db()
        self.assertEqual(request_for_staff.status, PasswordResetRequest.Status.PENDING)
        self.assertEqual(staff.post(url(request_for_staff), {"decision": "reject"}, format="json").status_code, 200)
        another = PasswordResetRequest.objects.create(user=staff_user)
        boss = APIClient()
        boss.force_authenticate(superuser)
        self.assertEqual(boss.post(url(another), {"decision": "approve"}, format="json").status_code, 200)

    def test_declined_reset_sends_no_email(self):
        self.client.post("/api/v1/auth/password-reset/", {"email": self.user.email}, format="json")
        reset_request = PasswordResetRequest.objects.get(user=self.user)
        admin = User.objects.create_user(email="decliner@example.test", username="decliner", handle="decliner", password="Admin-Unique-Password-123!", is_staff=True)
        staff = APIClient()
        staff.force_authenticate(admin)
        declined = staff.post(f"/api/v1/control-center/verifications/{reset_request.pk}/", {"decision": "reject"}, format="json")
        self.assertEqual(declined.status_code, 200)
        self.assertNotIn("email_sent", declined.data)
        self.assertEqual(len(mail.outbox), 0)

    def test_reset_confirmation_needs_a_current_administrator_approval(self):
        payload = {"uid": urlsafe_base64_encode(force_bytes(self.user.pk)), "token": default_token_generator.make_token(self.user), "password": "Another-Unique-Password-864!"}
        confirm = lambda: APIClient().post("/api/v1/auth/password-reset/confirm/", payload, format="json")
        self.assertEqual(confirm().status_code, 400)  # a well-formed token alone is not enough
        approval = PasswordResetRequest.objects.create(user=self.user, status=PasswordResetRequest.Status.APPROVED, reviewed_at=timezone.now() - timedelta(hours=25))
        self.assertEqual(confirm().status_code, 400)  # approval older than 24 hours
        approval.reviewed_at = timezone.now()
        approval.save(update_fields=["reviewed_at"])
        self.assertEqual(confirm().status_code, 200)

    def test_avatar_and_cover_reject_files_whose_extension_does_not_match_the_image(self):
        self.client.force_authenticate(self.user)
        png = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
        for field in ("avatar", "cover"):
            for name in ("evil.html", "evil.svg", "evil"):
                upload = SimpleUploadedFile(name, png, content_type="image/png")
                response = self.client.patch("/api/v1/auth/me/", {field: upload}, format="multipart")
                self.assertEqual(response.status_code, 400, f"{field} stored as {name}")
        self.user.refresh_from_db()
        self.assertFalse(self.user.avatar)
        self.assertFalse(self.user.cover)

    def test_reset_approval_and_delivery_are_admin_and_owner_scoped(self):
        request = self.client.post("/api/v1/auth/password-reset/", {"email": self.user.email}, format="json")
        reset_request = PasswordResetRequest.objects.get(user=self.user)
        self.client.force_authenticate(self.user)
        self.assertEqual(self.client.get("/api/v1/control-center/verifications/").status_code, 403)
        admin = User.objects.create_user(email="reviewer@example.test", username="reviewer", handle="reviewer", password="Reviewer-Unique-Password-321!", is_staff=True)
        self.client.force_authenticate(admin)
        self.assertEqual(self.client.get("/api/v1/control-center/verifications/").data["results"][0]["id"], reset_request.pk)
        self.client.post(f"/api/v1/control-center/verifications/{reset_request.pk}/", {"decision": "approve"}, format="json")
        other = User.objects.create_user(email="other@example.test", username="other", handle="other", password="Other-Unique-Password-321!")
        self.client.force_authenticate(other)
        self.assertEqual(self.client.get(f"/api/v1/auth/password-reset/approved/{reset_request.pk}/").status_code, 404)
        self.client.force_authenticate(self.user)
        self.assertEqual(self.client.get(f"/api/v1/auth/password-reset/approved/{reset_request.pk}/").status_code, 200)

    def test_browser_login_uses_http_only_refresh_cookie_and_refresh_requires_csrf(self):
        response = self.client.post("/api/v1/auth/token/", {
            "email": self.user.email, "password": "Strong-Unique-Password-987!",
        }, format="json", **self.csrf_header())
        self.assertEqual(response.status_code, 200)
        self.assertIn("access", response.data)
        self.assertNotIn("refresh", response.data)
        cookie = response.cookies["elsewhere_refresh"]
        self.assertTrue(cookie["httponly"])
        self.assertTrue(cookie["secure"])
        self.assertEqual(cookie["path"], "/api/v1/auth/")
        original_refresh = cookie.value

        denied = self.client.post("/api/v1/auth/token/refresh/", {}, format="json")
        self.assertEqual(denied.status_code, 403)
        csrf = self.csrf_header()
        refreshed = self.client.post("/api/v1/auth/token/refresh/", {}, format="json", **csrf)
        self.assertEqual(refreshed.status_code, 200)
        self.assertIn("access", refreshed.data)
        self.assertNotIn("refresh", refreshed.data)
        self.assertNotEqual(refreshed.cookies["elsewhere_refresh"].value, original_refresh)
        with self.assertRaises(TokenError):
            RefreshToken(original_refresh)

    def test_refresh_without_a_cookie_returns_an_empty_session(self):
        response = self.client.post("/api/v1/auth/token/refresh/", {}, format="json", **self.csrf_header())
        self.assertEqual(response.status_code, 204)

    def test_logout_blacklists_refresh_cookie(self):
        login = self.client.post("/api/v1/auth/token/", {
            "email": self.user.email, "password": "Strong-Unique-Password-987!",
        }, format="json", **self.csrf_header())
        raw_refresh = login.cookies["elsewhere_refresh"].value
        response = self.client.post("/api/v1/auth/logout/", {}, format="json", **self.csrf_header())
        self.assertEqual(response.status_code, 204)
        with self.assertRaises(TokenError):
            RefreshToken(raw_refresh)

    def test_verification_can_be_required_before_login(self):
        instance = InstanceSettings.current()
        instance.require_email_verification = True
        instance.save()
        response = self.client.post("/api/v1/auth/token/", {
            "email": self.user.email, "password": "Strong-Unique-Password-987!",
        }, format="json", **self.csrf_header())
        self.assertEqual(response.status_code, 403)

    def test_profile_privacy_setting_is_editable_by_owner(self):
        reader = User.objects.create_user(email="reader@example.test", username="reader", handle="reader", password="Strong-Unique-Password-987!")
        self.client.force_authenticate(reader)
        public_profile = self.client.get("/api/v1/profiles/member/")
        self.assertEqual(public_profile.status_code, 200)
        self.assertEqual(public_profile.data["follower_count"], 0)
        self.assertFalse(public_profile.data["is_following"])
        followed = self.client.post("/api/v1/follows/", {"following": self.user.pk}, format="json")
        self.assertEqual(followed.status_code, 201)
        self.assertTrue(followed.data["accepted"])
        refreshed_profile = self.client.get("/api/v1/profiles/member/")
        self.assertTrue(refreshed_profile.data["is_following"])
        self.assertEqual(refreshed_profile.data["follower_count"], 1)
        self.client.force_authenticate(self.user)
        response = self.client.patch("/api/v1/auth/me/", {"is_discoverable": False, "bio": "A private profile"}, format="json")
        self.assertEqual(response.status_code, 200)
        self.user.refresh_from_db()
        self.assertFalse(self.user.is_discoverable)
        self.assertEqual(self.user.bio, "A private profile")
        self.assertEqual(self.client.get("/api/v1/profiles/member/").status_code, 404)

    def test_profile_and_page_are_hidden_by_block_or_mute_relationships(self):
        from apps.moderation.models import UserRelation
        reader = User.objects.create_user(email="reader@example.test", username="reader", handle="reader", password="Strong-Unique-Password-987!")
        self.client.force_authenticate(reader)
        UserRelation.objects.create(owner=reader, target=self.user, kind=UserRelation.Kind.MUTE)
        # A profile I muted stays reachable (so Unmute works) but is hidden from the directory list.
        self.assertEqual(self.client.get("/api/v1/profiles/member/").status_code, 200)
        listed = self.client.get("/api/v1/profiles/").data
        self.assertNotIn("member", [item["handle"] for item in (listed["results"] if isinstance(listed, dict) else listed)])
        UserRelation.objects.all().delete()
        UserRelation.objects.create(owner=self.user, target=reader, kind=UserRelation.Kind.BLOCK)
        self.assertEqual(self.client.get("/api/v1/profiles/member/").status_code, 404)
        self.assertEqual(self.client.get("/api/v1/profiles/member/page/").status_code, 404)

    def test_animation_preference_is_persisted_and_returned_in_account_profile(self):
        self.client.force_authenticate(self.user)
        updated = self.client.patch("/api/v1/auth/me/", {"animations_enabled": False}, format="json")
        self.assertEqual(updated.status_code, 200)
        self.assertFalse(updated.data["animations_enabled"])
        self.user.refresh_from_db()
        self.assertFalse(self.user.animations_enabled)
        restored = self.client.get("/api/v1/auth/me/")
        self.assertFalse(restored.data["animations_enabled"])

    def test_new_accounts_complete_a_persisted_onboarding_step(self):
        self.client.force_authenticate(self.user)
        profile = self.client.get("/api/v1/auth/me/")
        self.assertFalse(profile.data["onboarding_completed"])
        completed = self.client.post("/api/v1/auth/onboarding/complete/", {}, format="json")
        self.assertEqual(completed.status_code, 200)
        self.assertTrue(completed.data["onboarding_completed"])
        self.user.refresh_from_db()
        self.assertTrue(self.user.onboarding_completed)

    def test_profile_page_endpoint_returns_safe_default_for_private_or_missing_page(self):
        from apps.core.models import StudioSite
        StudioSite.objects.create(owner=self.user, title="Private custom Page", about="Private notes", custom_css=".studio-site-hero h1 { font-size: 4rem; }", visibility="private")
        response = self.client.get("/api/v1/profiles/member/page/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["title"], "Member")
        self.assertEqual(response.data["about"], self.user.bio)
        self.assertEqual(response.data["custom_css"], "")
        self.assertIn("posts", response.data["sections"])

    def test_profile_page_endpoint_uses_published_custom_page_when_public(self):
        from apps.core.models import StudioSite
        from apps.publishing.models import Post, PostReaction
        reactor = User.objects.create_user(email="reactor@example.test", username="reactor", handle="reactor", password="Strong-Unique-Password-987!")
        StudioSite.objects.create(owner=self.user, title="Public Page", about="Public introduction", custom_css=".studio-site-hero h1 { font-size: 4rem; }", sections=["posts", "about"], visibility="public")
        post = Post.objects.create(author=self.user, body="A post on my Page")
        PostReaction.objects.create(post=post, user=reactor, kind="like")
        Post.objects.create(author=reactor, body="A reply", reply_to=post)
        response = self.client.get("/api/v1/profiles/member/page/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["title"], "Public Page")
        self.assertEqual(response.data["sections"], ["posts", "about"])
        self.assertIn("font-size", response.data["custom_css"])
        self.assertEqual(response.data["posts"][0]["like_count"], 1)
        self.assertEqual(response.data["posts"][0]["reply_count"], 1)
