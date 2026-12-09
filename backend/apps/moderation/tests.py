from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient
from .models import Report, ReportAppeal, UserRelation

class ModerationAPITests(TestCase):
    def setUp(self):
        User = get_user_model()
        self.reporter = User.objects.create_user(username="reporter", email="reporter@example.test", handle="reporter", password="a-long-test-password")
        self.target = User.objects.create_user(username="target", email="target@example.test", handle="target", password="a-long-test-password")
        self.staff = User.objects.create_user(username="moderator", email="moderator@example.test", handle="moderator", password="a-long-test-password", is_staff=True)
        self.client = APIClient()

    def test_relations_are_private_and_owner_scoped(self):
        from apps.federation.models import Follow
        Follow.objects.create(follower=self.reporter, following=self.target, accepted=True)
        self.client.force_authenticate(self.reporter)
        response = self.client.post("/api/v1/relations/", {"target": self.target.pk, "kind": "block"}, format="json")
        self.assertEqual(response.status_code, 201)
        self.assertEqual(UserRelation.objects.filter(owner=self.reporter, target=self.target, kind="block").count(), 1)
        self.assertFalse(Follow.objects.filter(follower=self.reporter, following=self.target).exists())
        listed = self.client.get("/api/v1/relations/").data["results"][0]
        self.assertEqual((listed["target_handle"], listed["target_display_name"], listed["target_avatar"]), (self.target.handle, self.target.display_name, None))
        self.client.force_authenticate(self.target)
        self.assertEqual(self.client.get("/api/v1/relations/").data["count"], 0)

    def test_report_review_is_staff_only_and_audited(self):
        self.client.force_authenticate(self.reporter)
        created = self.client.post("/api/v1/reports/", {"target_type": "profile", "target_id": str(self.target.pk), "reason": "harassment", "details": "Repeated unwanted contact"}, format="json")
        self.assertEqual(created.status_code, 201)
        report = Report.objects.get(pk=created.data["id"])
        self.assertEqual(self.client.post(f"/api/v1/reports/{report.pk}/review/", {"status": "resolved"}, format="json").status_code, 403)
        self.client.force_authenticate(self.staff)
        reviewed = self.client.post(f"/api/v1/reports/{report.pk}/review/", {"status": "resolved", "notes": "Reviewed evidence"}, format="json")
        self.assertEqual(reviewed.status_code, 200)
        self.assertEqual(report.actions.count(), 1)

    def test_account_target_can_appeal_a_closed_report(self):
        report = Report.objects.create(reporter=self.reporter, target_type="profile", target_id=str(self.target.pk), reason="spam", status=Report.Status.DISMISSED)
        self.client.force_authenticate(self.target)
        response = self.client.post("/api/v1/appeals/", {"report": report.pk, "statement": "This report concerns my account."}, format="json")
        self.assertEqual(response.status_code, 201)
        self.assertTrue(ReportAppeal.objects.filter(report=report, appellant=self.target).exists())

    def test_reports_reject_unknown_targets(self):
        self.client.force_authenticate(self.reporter)
        response = self.client.post("/api/v1/reports/", {
            "target_type": "post", "target_id": "999999", "reason": "spam",
        }, format="json")
        self.assertEqual(response.status_code, 400)

    def test_users_can_delete_only_their_own_notifications(self):
        from apps.core.models import Notification
        own = Notification.objects.create(recipient=self.reporter, kind="social", message="Hello")
        other = Notification.objects.create(recipient=self.target, kind="social", message="Private")
        self.client.force_authenticate(self.reporter)
        self.assertEqual(self.client.delete(f"/api/v1/notifications/{own.pk}/").status_code, 204)
        self.assertEqual(self.client.delete(f"/api/v1/notifications/{other.pk}/").status_code, 404)

    def test_notification_preferences_filter_activity_and_validate_categories(self):
        from apps.core.notifications import notify
        self.reporter.notification_preferences = {"social": False, "mentions": True}
        self.reporter.save(update_fields=["notification_preferences"])
        self.assertIsNone(notify(recipient=self.reporter, actor=self.target, kind="post_reply", message="Reply", target_type="post", target_id="1"))
        mention = notify(recipient=self.reporter, actor=self.target, kind="mention", message="Mention", target_type="post", target_id="1")
        self.assertIsNotNone(mention)
        self.client.force_authenticate(self.reporter)
        invalid = self.client.patch("/api/v1/auth/me/", {"notification_preferences": {"unknown": False}}, format="json")
        self.assertEqual(invalid.status_code, 400)
        saved = self.client.patch("/api/v1/auth/me/", {"notification_preferences": {"social": False, "mentions": True}}, format="json")
        self.assertEqual(saved.status_code, 200)
        self.assertEqual(saved.data["notification_preferences"], {"social": False, "mentions": True})
        self.assertNotIn("notification_preferences", self.client.get(f"/api/v1/profiles/{self.reporter.handle}/").data)
        from apps.core.notifications import notify_once
        first = notify_once(recipient=self.reporter, actor=self.target, kind="mention", message="Mentioned", target_type="post", target_id="9")
        second = notify_once(recipient=self.reporter, actor=self.target, kind="mention", message="Mentioned again", target_type="post", target_id="9")
        self.assertEqual(first.pk, second.pk)
