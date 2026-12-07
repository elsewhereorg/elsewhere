from unittest import mock

from django.contrib.auth import get_user_model
from django.test import override_settings
from rest_framework.test import APITestCase

from apps.moderation.models import UserRelation
from .models import Notification, PushDevice
from .tasks import send_push_for_notification

TOKEN = "ExponentPushToken[abc123]"
OTHER_TOKEN = "ExpoPushToken[xyz789]"


def ok_tickets(messages):
    return {"data": [{"status": "ok", "id": str(i)} for i, _ in enumerate(messages)]}


class PushDeviceApiTests(APITestCase):
    def setUp(self):
        User = get_user_model()
        self.alice = User.objects.create_user(username="push-alice", email="alice@example.test", handle="pushalice", password="a-long-test-password")
        self.bob = User.objects.create_user(username="push-bob", email="bob@example.test", handle="pushbob", password="a-long-test-password")

    def test_requires_authentication(self):
        response = self.client.post("/api/v1/push-devices/", {"token": TOKEN, "platform": "ios"}, format="json")
        self.assertIn(response.status_code, (401, 403))

    def test_register_is_an_upsert_that_moves_the_token_to_the_new_user(self):
        self.client.force_authenticate(self.alice)
        first = self.client.post("/api/v1/push-devices/", {"token": TOKEN, "platform": "ios"}, format="json")
        self.assertEqual(first.status_code, 201)
        again = self.client.post("/api/v1/push-devices/", {"token": TOKEN, "platform": "ios"}, format="json")
        self.assertEqual(again.status_code, 200)
        self.client.force_authenticate(self.bob)
        moved = self.client.post("/api/v1/push-devices/", {"token": TOKEN, "platform": "android"}, format="json")
        self.assertEqual(moved.status_code, 200)
        device = PushDevice.objects.get(token=TOKEN)
        self.assertEqual(device.user, self.bob)
        self.assertEqual(device.platform, "android")
        self.assertEqual(PushDevice.objects.count(), 1)

    def test_rejects_tokens_that_are_not_expo_tokens(self):
        self.client.force_authenticate(self.alice)
        for bad in ["not-a-token", "ExponentPushToken[]", "ExponentPushToken[a/b]"]:
            response = self.client.post("/api/v1/push-devices/", {"token": bad, "platform": "ios"}, format="json")
            self.assertEqual(response.status_code, 400, bad)

    def test_users_only_see_and_delete_their_own_devices(self):
        PushDevice.objects.create(user=self.alice, token=TOKEN, platform="ios")
        PushDevice.objects.create(user=self.bob, token=OTHER_TOKEN, platform="android")
        self.client.force_authenticate(self.bob)
        listed = self.client.get("/api/v1/push-devices/")
        self.assertEqual([item["token"] for item in listed.data["results"]], [OTHER_TOKEN])
        self.assertEqual(self.client.delete(f"/api/v1/push-devices/{TOKEN}/").status_code, 404)
        self.assertTrue(PushDevice.objects.filter(token=TOKEN).exists())
        self.assertEqual(self.client.delete(f"/api/v1/push-devices/{OTHER_TOKEN}/").status_code, 204)
        self.assertFalse(PushDevice.objects.filter(token=OTHER_TOKEN).exists())


@mock.patch("apps.core.tasks._post_to_expo", side_effect=ok_tickets)
class PushDeliveryTests(APITestCase):
    def setUp(self):
        User = get_user_model()
        self.alice = User.objects.create_user(username="deliver-alice", email="da@example.test", handle="deliveralice", password="a-long-test-password")
        self.bob = User.objects.create_user(username="deliver-bob", email="db@example.test", handle="deliverbob", password="a-long-test-password")
        self.device = PushDevice.objects.create(user=self.alice, token=TOKEN, platform="ios")

    def notify(self, **overrides):
        fields = {"recipient": self.alice, "actor": self.bob, "kind": "like", "message": "@deliverbob liked your post", "target_type": "post", "target_id": "7"}
        fields.update(overrides)
        with self.captureOnCommitCallbacks(execute=True):
            return Notification.objects.create(**fields)

    def test_new_notification_sends_one_push_with_routing_data_and_badge(self, post):
        notification = self.notify()
        self.assertEqual(post.call_count, 1)
        [message] = post.call_args.args[0]
        self.assertEqual(message["to"], TOKEN)
        self.assertEqual(message["body"], "@deliverbob liked your post")
        self.assertEqual(message["badge"], 1)
        self.assertEqual(message["data"], {"id": notification.pk, "kind": "like", "target_type": "post", "target_id": "7"})

    def test_updating_a_notification_does_not_push_again(self, post):
        notification = self.notify()
        with self.captureOnCommitCallbacks(execute=True):
            notification.message = "edited"
            notification.save()
        self.assertEqual(post.call_count, 1)

    def test_blocked_and_muted_actors_are_not_pushed(self, post):
        for owner, target, kind in [(self.alice, self.bob, "mute"), (self.alice, self.bob, "block"), (self.bob, self.alice, "block")]:
            relation = UserRelation.objects.create(owner=owner, target=target, kind=kind)
            self.notify()
            relation.delete()
        post.assert_not_called()

    def test_password_reset_message_is_replaced_with_a_generic_line(self, post):
        self.notify(kind="password_reset", actor=None, message="Your reset code is 123456")
        [message] = post.call_args.args[0]
        self.assertEqual(message["body"], "Account security update")
        self.assertNotIn("123456", str(message))

    def test_unregistered_devices_are_disabled(self, post):
        post.side_effect = lambda messages: {"data": [{"status": "error", "message": "gone", "details": {"error": "DeviceNotRegistered"}}]}
        self.notify()
        self.device.refresh_from_db()
        self.assertIsNotNone(self.device.disabled_at)
        post.reset_mock()
        post.side_effect = ok_tickets
        self.notify()
        post.assert_not_called()

    def test_disabled_push_sends_nothing(self, post):
        with override_settings(PUSH_ENABLED=False):
            notification = self.notify()
            self.assertEqual(send_push_for_notification(notification.pk), 0)
        post.assert_not_called()

    def test_large_device_lists_are_batched(self, post):
        PushDevice.objects.bulk_create([PushDevice(user=self.alice, token=f"ExpoPushToken[t{i}]", platform="android") for i in range(150)])
        self.notify()
        self.assertEqual([len(call.args[0]) for call in post.call_args_list], [100, 51])
