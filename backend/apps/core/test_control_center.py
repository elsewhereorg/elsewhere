from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from apps.federation.models import RemoteInstance
from .models import AuditEvent


class ControlCenterAPITests(TestCase):
    def setUp(self):
        self.staff = get_user_model().objects.create_user(username="control-owner", email="control-owner@example.test", handle="controlowner", password="a-long-test-password", is_staff=True)
        self.member = get_user_model().objects.create_user(username="control-member", email="control-member@example.test", handle="controlmember", password="a-long-test-password")
        self.client = APIClient()

    def test_control_center_requires_staff(self):
        self.client.force_authenticate(self.member)
        self.assertEqual(self.client.get("/api/v1/control-center/overview/").status_code, 403)

    def test_staff_can_read_overview_and_audit_events(self):
        AuditEvent.objects.create(actor=self.staff, action="test.event")
        self.client.force_authenticate(self.staff)
        overview = self.client.get("/api/v1/control-center/overview/")
        audit = self.client.get("/api/v1/control-center/audit-events/")
        self.assertEqual(overview.status_code, 200)
        self.assertEqual(overview.data["counts"]["members"], 2)
        self.assertEqual(audit.status_code, 200)
        self.assertEqual(audit.data[0]["action"], "test.event")

    def test_staff_can_block_a_remote_instance_and_action_is_audited(self):
        remote = RemoteInstance.objects.create(domain="remote.example", public_key="test-key")
        self.client.force_authenticate(self.staff)
        response = self.client.patch(f"/api/v1/control-center/federation/{remote.pk}/", {"is_blocked": True}, format="json")
        self.assertEqual(response.status_code, 200)
        remote.refresh_from_db()
        self.assertTrue(remote.is_blocked)
        self.assertTrue(AuditEvent.objects.filter(action="federation.instance.blocked", target_id=str(remote.pk)).exists())
        detail = self.client.get(f"/api/v1/control-center/federation/{remote.pk}/")
        self.assertEqual(detail.status_code, 200)
        self.assertTrue(detail.data["is_blocked"])
