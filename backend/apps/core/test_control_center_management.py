from django.contrib.auth import get_user_model
from rest_framework.test import APITestCase

from apps.communities.models import Membership, World
from .models import AuditEvent


class ControlCenterManagementTests(APITestCase):
    def setUp(self):
        User = get_user_model()
        self.admin = User.objects.create_user(username="cc-admin", email="cc-admin@example.test", handle="ccadmin", password="a-long-test-password", is_staff=True)
        self.member = User.objects.create_user(username="cc-member", email="cc-member@example.test", handle="ccmember", password="a-long-test-password")
        self.world = World.objects.create(name="Control World", slug="control-world", description="Test", owner=self.admin)
        self.membership = Membership.objects.create(world=self.world, user=self.member, role=Membership.Role.MEMBER)
        self.client.force_authenticate(self.admin)

    def test_member_search_and_suspend_are_staff_only_and_audited(self):
        response = self.client.get("/api/v1/control-center/members/?q=ccmember")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["count"], 1)
        suspended = self.client.patch(f"/api/v1/control-center/members/{self.member.pk}/", {"is_active": False}, format="json")
        self.assertEqual(suspended.status_code, 200)
        self.member.refresh_from_db()
        self.assertFalse(self.member.is_active)
        self.assertTrue(AuditEvent.objects.filter(action="member.suspended", target_id=str(self.member.pk)).exists())

    def test_admin_cannot_suspend_their_own_account(self):
        response = self.client.patch(f"/api/v1/control-center/members/{self.admin.pk}/", {"is_active": False}, format="json")
        self.assertEqual(response.status_code, 400)

    def test_world_moderator_role_can_be_assigned_and_is_audited(self):
        response = self.client.patch("/api/v1/control-center/world-roles/", {"world_id": self.world.pk, "user_id": self.member.pk, "role": "moderator"}, format="json")
        self.assertEqual(response.status_code, 200)
        self.membership.refresh_from_db()
        self.assertEqual(self.membership.role, Membership.Role.MODERATOR)
        self.assertTrue(AuditEvent.objects.filter(action="world.membership.role_changed").exists())

    def test_world_owner_role_cannot_be_changed(self):
        owner_membership = Membership.objects.create(world=self.world, user=self.admin, role=Membership.Role.OWNER)
        response = self.client.patch("/api/v1/control-center/world-roles/", {"world_id": self.world.pk, "user_id": self.admin.pk, "role": "member"}, format="json")
        self.assertEqual(response.status_code, 400)
        owner_membership.refresh_from_db()
        self.assertEqual(owner_membership.role, Membership.Role.OWNER)

    def test_storage_status_does_not_expose_credentials(self):
        response = self.client.get("/api/v1/control-center/storage/")
        self.assertEqual(response.status_code, 200)
        self.assertNotIn("AWS_SECRET_ACCESS_KEY", response.data)
        self.assertNotIn("AWS_ACCESS_KEY_ID", response.data)

    def test_non_staff_cannot_access_management_endpoints(self):
        self.client.force_authenticate(self.member)
        self.assertEqual(self.client.get("/api/v1/control-center/members/").status_code, 403)
        self.assertEqual(self.client.get("/api/v1/control-center/world-roles/").status_code, 403)
