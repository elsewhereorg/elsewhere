import hashlib
from unittest import mock

from django.contrib.auth import get_user_model
from django.test import override_settings
from rest_framework.test import APITestCase

from apps.moderation.models import UserRelation
from .models import Notification, PushDevice
from .tasks import send_push_for_notification

TOKEN = "ExponentPushToken[abc123]"
OTHER_TOKEN = "ExpoPushToken[xyz789]"
INSTALL = "install-" + "a" * 32
OTHER_INSTALL = "install-" + "b" * 32
INSTALL_HASH = hashlib.sha256(INSTALL.encode()).hexdigest()


def ok_tickets(messages):
    return {"data": [{"status": "ok", "id": str(i)} for i, _ in enumerate(messages)]}


class PushDeviceApiTests(APITestCase):
    def setUp(self):
        User = get_user_model()
        self.alice = User.objects.create_user(username="push-alice", email="alice@example.test", handle="pushalice", password="a-long-test-password")
        self.bob = User.objects.create_user(username="push-bob", email="bob@example.test", handle="pushbob", password="a-long-test-password")

    def register(self, token=TOKEN, platform="ios", install_id=None):
        body = {"token": token, "platform": platform}
        if install_id is not None:
            body["install_id"] = install_id
        return self.client.post("/api/v1/push-devices/", body, format="json")

    def test_requires_authentication(self):
        response = self.register()
        self.assertIn(response.status_code, (401, 403))

    def test_first_registration_mints_a_secret_that_is_stored_only_as_a_hash(self):
        self.client.force_authenticate(self.alice)
        first = self.register()
        self.assertEqual(first.status_code, 201)
        secret = first.data["install_id"]
        self.assertGreaterEqual(len(secret), 32)
        device = PushDevice.objects.get(token=TOKEN)
        self.assertEqual(device.install_secret_hash, hashlib.sha256(secret.encode()).hexdigest())
        self.assertNotIn("install_id", self.register(install_id=secret).data)

    def test_same_install_can_reregister_and_hand_the_token_to_the_next_account(self):
        self.client.force_authenticate(self.alice)
        secret = self.register().data["install_id"]
        self.assertEqual(self.register(install_id=secret).status_code, 200)
        self.client.force_authenticate(self.bob)
        moved = self.register(platform="android", install_id=secret)
        self.assertEqual(moved.status_code, 200)
        device = PushDevice.objects.get(token=TOKEN)
        self.assertEqual(device.user, self.bob)
        self.assertEqual(device.platform, "android")
        self.assertEqual(PushDevice.objects.count(), 1)

    def test_a_known_token_cannot_be_taken_over_without_its_secret(self):
        self.client.force_authenticate(self.alice)
        self.register()
        self.client.force_authenticate(self.bob)
        self.assertEqual(self.register().status_code, 409)
        self.assertEqual(self.register(install_id=OTHER_INSTALL).status_code, 409)
        self.assertEqual(PushDevice.objects.get(token=TOKEN).user, self.alice)

    def test_install_id_must_be_long_when_given(self):
        self.client.force_authenticate(self.alice)
        self.assertEqual(self.register(install_id="short").status_code, 400)

    def test_rejects_tokens_that_are_not_expo_tokens(self):
        self.client.force_authenticate(self.alice)
        for bad in ["not-a-token", "ExponentPushToken[]", "ExponentPushToken[a/b]"]:
            self.assertEqual(self.register(token=bad).status_code, 400, bad)

    def test_users_only_see_and_delete_their_own_devices(self):
        PushDevice.objects.create(user=self.alice, token=TOKEN, platform="ios", install_secret_hash=INSTALL_HASH)
        PushDevice.objects.create(user=self.bob, token=OTHER_TOKEN, platform="android", install_secret_hash=INSTALL_HASH)
        self.client.force_authenticate(self.bob)
        listed = self.client.get("/api/v1/push-devices/")
        self.assertEqual([item["token"] for item in listed.data["results"]], [OTHER_TOKEN])
        self.assertEqual(self.client.delete(f"/api/v1/push-devices/{TOKEN}/").status_code, 404)
        self.assertTrue(PushDevice.objects.filter(token=TOKEN).exists())
        self.assertEqual(self.client.delete(f"/api/v1/push-devices/{OTHER_TOKEN}/").status_code, 204)
        self.assertIsNotNone(PushDevice.objects.get(token=OTHER_TOKEN).disabled_at)
        self.assertEqual(self.client.get("/api/v1/push-devices/").data["results"], [])

    def test_signed_out_token_stays_bound_to_its_install(self):
        self.client.force_authenticate(self.alice)
        secret = self.register().data["install_id"]
        self.client.delete(f"/api/v1/push-devices/{TOKEN}/")
        self.client.force_authenticate(self.bob)
        self.assertEqual(self.register().status_code, 409)
        self.client.force_authenticate(self.alice)
        self.assertEqual(self.register(install_id=secret).status_code, 200)
        self.assertIsNone(PushDevice.objects.get(token=TOKEN).disabled_at)


@mock.patch("apps.core.tasks._post_to_expo", side_effect=ok_tickets)
class PushDeliveryTests(APITestCase):
    def setUp(self):
        User = get_user_model()
        self.alice = User.objects.create_user(username="deliver-alice", email="da@example.test", handle="deliveralice", password="a-long-test-password")
        self.bob = User.objects.create_user(username="deliver-bob", email="db@example.test", handle="deliverbob", password="a-long-test-password")
        self.device = PushDevice.objects.create(user=self.alice, token=TOKEN, platform="ios", install_secret_hash=INSTALL_HASH)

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

    def test_deactivated_accounts_get_no_push(self, post):
        self.alice.is_active = False
        self.alice.save()
        self.notify()
        post.assert_not_called()

    def test_disabled_push_sends_nothing(self, post):
        with override_settings(PUSH_ENABLED=False):
            notification = self.notify()
            self.assertEqual(send_push_for_notification(notification.pk), 0)
        post.assert_not_called()

    def test_large_device_lists_are_batched(self, post):
        PushDevice.objects.bulk_create([PushDevice(user=self.alice, token=f"ExpoPushToken[t{i}]", platform="android", install_secret_hash=INSTALL_HASH) for i in range(150)])
        self.notify()
        self.assertEqual([len(call.args[0]) for call in post.call_args_list], [100, 51])


class UnreadCountTests(APITestCase):
    def test_counts_only_visible_unread_notifications(self):
        User = get_user_model()
        alice = User.objects.create_user(username="uc-alice", email="uca@example.test", handle="ucalice", password="a-long-test-password")
        bob = User.objects.create_user(username="uc-bob", email="ucb@example.test", handle="ucbob", password="a-long-test-password")
        carol = User.objects.create_user(username="uc-carol", email="ucc@example.test", handle="uccarol", password="a-long-test-password")
        Notification.objects.create(recipient=alice, actor=bob, kind="like", message="liked")
        Notification.objects.create(recipient=alice, actor=carol, kind="like", message="liked")
        read = Notification.objects.create(recipient=alice, actor=bob, kind="like", message="liked")
        read.read_at = read.created_at
        read.save()
        UserRelation.objects.create(owner=alice, target=carol, kind="mute")
        self.client.force_authenticate(alice)
        self.assertEqual(self.client.get("/api/v1/notifications/unread-count/").data, {"count": 1})
