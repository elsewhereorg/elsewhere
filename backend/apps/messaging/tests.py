from django.contrib.auth import get_user_model
from django.test import TestCase
from django.test import TransactionTestCase
from rest_framework.test import APIClient
from django.core.files.uploadedfile import SimpleUploadedFile

from .models import Conversation, Participant, Message


class MessagingPermissionTests(TestCase):
    def setUp(self):
        from django.core.cache import cache
        cache.clear()
        User = get_user_model()
        self.alice = User.objects.create_user(username="alice", email="alice@example.test", handle="alice", display_name="Alice Adams", password="a-long-test-password")
        self.bob = User.objects.create_user(username="bob", email="bob@example.test", handle="bob", display_name="Bob Brown", password="a-long-test-password")
        self.outsider = User.objects.create_user(username="outsider", email="outsider@example.test", handle="outsider", password="a-long-test-password")
        self.conversation = Conversation.objects.create(title="Direct")
        Participant.objects.create(conversation=self.conversation, user=self.alice)
        Participant.objects.create(conversation=self.conversation, user=self.bob)
        self.message = Message.objects.create(conversation=self.conversation, sender=self.alice, body="Hello")
        self.bob_message = Message.objects.create(conversation=self.conversation, sender=self.bob, body="Hi Alice")
        self.client = APIClient()

    def test_participant_can_read_and_send_messages(self):
        self.client.force_authenticate(self.bob)
        response = self.client.get("/api/v1/messages/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["results"][0]["body"], "Hello")
        sent = self.client.post("/api/v1/messages/", {"conversation": self.conversation.pk, "body": "Hi back"}, format="json")
        self.assertEqual(sent.status_code, 201)
        self.assertTrue(Message.objects.filter(conversation=self.conversation, sender=self.bob, body="Hi back").exists())

    def test_participant_can_issue_short_lived_conversation_scoped_socket_ticket(self):
        self.client.force_authenticate(self.bob)
        response = self.client.post(f"/api/v1/conversations/{self.conversation.pk}/websocket-ticket/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["expires_in"], 60)
        from django.core import signing
        claims = signing.loads(response.data["ticket"], salt="elsewhere.websocket", max_age=60)
        self.assertEqual(claims, {"user_id": self.bob.pk, "conversation_id": self.conversation.pk})

    def test_non_participant_cannot_issue_socket_ticket(self):
        self.client.force_authenticate(self.outsider)
        response = self.client.post(f"/api/v1/conversations/{self.conversation.pk}/websocket-ticket/")
        self.assertEqual(response.status_code, 404)

    def test_non_participant_cannot_read_or_send_messages(self):
        self.client.force_authenticate(self.outsider)
        self.assertEqual(self.client.get("/api/v1/messages/").data["count"], 0)
        response = self.client.post("/api/v1/messages/", {"conversation": self.conversation.pk, "body": "Intrusion"}, format="json")
        self.assertEqual(response.status_code, 403)
        self.assertFalse(Message.objects.filter(body="Intrusion").exists())

    def test_user_can_start_a_persistent_direct_conversation(self):
        self.client.force_authenticate(self.outsider)
        response = self.client.post("/api/v1/conversations/", {"title": "With Alice", "participant_ids": [self.alice.pk]}, format="json")
        self.assertEqual(response.status_code, 201)
        conversation = Conversation.objects.get(pk=response.data["id"])
        self.assertEqual(set(conversation.participants.values_list("id", flat=True)), {self.alice.pk, self.outsider.pk})
        self.assertFalse(conversation.is_group)

    def test_conversation_creation_rejects_self_and_unknown_participants(self):
        self.client.force_authenticate(self.outsider)
        self.assertEqual(self.client.post("/api/v1/conversations/", {"participant_ids": [self.outsider.pk]}, format="json").status_code, 400)
        self.assertEqual(self.client.post("/api/v1/conversations/", {"participant_ids": [999999]}, format="json").status_code, 400)

    def test_read_receipt_clears_unread_messages(self):
        self.client.force_authenticate(self.bob)
        listing = self.client.get("/api/v1/conversations/")
        self.assertEqual(listing.data["results"][0]["unread_count"], 1)
        response = self.client.post(f"/api/v1/conversations/{self.conversation.pk}/mark-read/", {}, format="json")
        self.assertEqual(response.status_code, 200)
        listing = self.client.get("/api/v1/conversations/")
        self.assertEqual(listing.data["results"][0]["unread_count"], 0)

    def test_message_can_include_an_attachment(self):
        self.client.force_authenticate(self.bob)
        upload = SimpleUploadedFile("note.txt", b"A safe attachment", content_type="text/plain")
        response = self.client.post("/api/v1/messages/", {"conversation": self.conversation.pk, "body": "See attached", "attachment": upload}, format="multipart")
        self.assertEqual(response.status_code, 201)
        self.assertTrue(response.data["attachment"])

    def test_empty_message_is_rejected(self):
        self.client.force_authenticate(self.bob)
        response = self.client.post("/api/v1/messages/", {"conversation": self.conversation.pk, "body": "   "}, format="json")
        self.assertEqual(response.status_code, 400)

    def test_sending_a_message_moves_conversation_to_the_top(self):
        newer = Conversation.objects.create(title="Older activity")
        Participant.objects.create(conversation=newer, user=self.bob)
        Participant.objects.create(conversation=newer, user=self.alice)
        self.client.force_authenticate(self.bob)
        self.client.post("/api/v1/messages/", {"conversation": newer.pk, "body": "New activity"}, format="json")
        listing = self.client.get("/api/v1/conversations/")
        self.assertEqual(listing.data["results"][0]["id"], newer.pk)

    def test_direct_conversation_serializes_participant_profiles_for_both_sides(self):
        for viewer, other in ((self.alice, self.bob), (self.bob, self.alice)):
            with self.subTest(viewer=viewer.handle):
                self.client.force_authenticate(viewer)
                response = self.client.get("/api/v1/conversations/")
                self.assertEqual(response.status_code, 200)
                conversation = response.data["results"][0]
                participants = {person["id"]: person for person in conversation["participants"]}
                self.assertEqual(set(participants), {self.alice.pk, self.bob.pk})
                self.assertEqual(participants[other.pk]["handle"], other.handle)
                self.assertEqual(participants[other.pk]["display_name"], other.display_name)
                self.assertEqual(participants[viewer.pk]["handle"], viewer.handle)

    def test_message_sender_profile_is_the_actual_author_for_both_viewers(self):
        for viewer in (self.alice, self.bob):
            with self.subTest(viewer=viewer.handle):
                self.client.force_authenticate(viewer)
                response = self.client.get("/api/v1/messages/")
                serialized = {item["id"]: item for item in response.data["results"]}
                for message, author in ((serialized[self.message.pk], self.alice), (serialized[self.bob_message.pk], self.bob)):
                    self.assertEqual(message["sender"]["id"], author.pk)
                    self.assertEqual(message["sender"]["handle"], author.handle)
                    self.assertEqual(message["sender"]["display_name"], author.display_name)

    def test_group_conversation_serializes_every_member_profile(self):
        group = Conversation.objects.create(title="Group", is_group=True)
        for user in (self.alice, self.bob, self.outsider):
            Participant.objects.create(conversation=group, user=user)
        self.client.force_authenticate(self.bob)
        response = self.client.get("/api/v1/conversations/")
        serialized = next(item for item in response.data["results"] if item["id"] == group.pk)
        self.assertTrue(serialized["is_group"])
        self.assertEqual({person["id"] for person in serialized["participants"]}, {self.alice.pk, self.bob.pk, self.outsider.pk})


class ConversationSocketTests(TransactionTestCase):
    reset_sequences = True

    def setUp(self):
        from django.core.cache import cache
        cache.clear()
        User = get_user_model()
        self.alice = User.objects.create_user(username="socket-alice", email="socket-alice@example.test", handle="socketalice", password="a-long-test-password")
        self.bob = User.objects.create_user(username="socket-bob", email="socket-bob@example.test", handle="socketbob", password="a-long-test-password")
        self.outsider = User.objects.create_user(username="socket-outsider", email="socket-outsider@example.test", handle="socketoutsider", password="a-long-test-password")
        self.conversation = Conversation.objects.create(title="Socket")
        Participant.objects.create(conversation=self.conversation, user=self.alice)
        Participant.objects.create(conversation=self.conversation, user=self.bob)
        self.client = APIClient()

    async def test_only_participants_can_connect_and_participants_receive_typing_events(self):
        from django.core import signing
        from channels.testing import WebsocketCommunicator
        from config.asgi import application

        def ticket(user):
            return signing.dumps({"user_id": user.pk, "conversation_id": self.conversation.pk}, salt="elsewhere.websocket")

        headers = [(b"host", b"localhost"), (b"origin", b"http://localhost")]
        outsider_socket = WebsocketCommunicator(application, f"/ws/conversations/{self.conversation.pk}/?ticket={ticket(self.outsider)}", headers=headers)
        connected, close_code = await outsider_socket.connect()
        self.assertFalse(connected)
        self.assertEqual(close_code, 4403)

        alice_socket = WebsocketCommunicator(application, f"/ws/conversations/{self.conversation.pk}/?ticket={ticket(self.alice)}", headers=headers)
        bob_socket = WebsocketCommunicator(application, f"/ws/conversations/{self.conversation.pk}/?ticket={ticket(self.bob)}", headers=headers)
        alice_connected, _ = await alice_socket.connect()
        bob_connected, _ = await bob_socket.connect()
        self.assertTrue(alice_connected)
        self.assertTrue(bob_connected)
        self.assertEqual(await alice_socket.receive_json_from(timeout=2), {"type": "presence", "user_id": self.bob.pk, "online": True})
        self.assertEqual(await bob_socket.receive_json_from(timeout=2), {"type": "presence", "user_id": self.alice.pk, "online": True})
        await alice_socket.send_json_to({"type": "typing", "typing": True})
        event = await bob_socket.receive_json_from(timeout=2)
        self.assertEqual(event, {"type": "typing", "user_id": self.alice.pk, "typing": True})
        await alice_socket.disconnect()
        await bob_socket.disconnect()

    async def test_persisted_messages_are_fanned_out_to_connected_participants(self):
        from django.core import signing
        from asgiref.sync import sync_to_async
        from channels.testing import WebsocketCommunicator
        from config.asgi import application

        def ticket(user):
            return signing.dumps({"user_id": user.pk, "conversation_id": self.conversation.pk}, salt="elsewhere.websocket")

        headers = [(b"host", b"localhost"), (b"origin", b"http://localhost")]
        alice_socket = WebsocketCommunicator(application, f"/ws/conversations/{self.conversation.pk}/?ticket={ticket(self.alice)}", headers=headers)
        bob_socket = WebsocketCommunicator(application, f"/ws/conversations/{self.conversation.pk}/?ticket={ticket(self.bob)}", headers=headers)
        self.assertTrue((await alice_socket.connect())[0])
        self.assertTrue((await bob_socket.connect())[0])
        await alice_socket.receive_json_from(timeout=2)
        await bob_socket.receive_json_from(timeout=2)

        self.client.force_authenticate(self.alice)
        response = await sync_to_async(self.client.post, thread_sensitive=True)("/api/v1/messages/", {"conversation": self.conversation.pk, "body": "Live delivery works"}, format="json")
        self.assertEqual(response.status_code, 201)
        event = await bob_socket.receive_json_from(timeout=2)
        self.assertEqual(event["type"], "message")
        self.assertEqual(event["message"]["body"], "Live delivery works")
        self.assertEqual(event["message"]["sender"]["id"], self.alice.pk)
        await alice_socket.disconnect()
        await bob_socket.disconnect()

    async def test_presence_stays_online_until_the_last_socket_disconnects(self):
        from django.core import signing
        from channels.testing import WebsocketCommunicator
        from config.asgi import application

        def ticket(user):
            return signing.dumps({"user_id": user.pk, "conversation_id": self.conversation.pk}, salt="elsewhere.websocket")

        headers = [(b"host", b"localhost"), (b"origin", b"http://localhost")]
        path = f"/ws/conversations/{self.conversation.pk}/?ticket={ticket(self.alice)}"
        alice_first = WebsocketCommunicator(application, path, headers=headers)
        alice_second = WebsocketCommunicator(application, path, headers=headers)
        bob_socket = WebsocketCommunicator(application, f"/ws/conversations/{self.conversation.pk}/?ticket={ticket(self.bob)}", headers=headers)
        self.assertTrue((await alice_first.connect())[0])
        self.assertTrue((await alice_second.connect())[0])
        self.assertTrue((await bob_socket.connect())[0])
        self.assertEqual(await bob_socket.receive_json_from(timeout=2), {"type": "presence", "user_id": self.alice.pk, "online": True})
        await alice_first.receive_json_from(timeout=2)
        await alice_second.receive_json_from(timeout=2)
        await alice_first.disconnect()
        self.assertTrue(await bob_socket.receive_nothing(timeout=0.1))
        await alice_second.disconnect()
        self.assertEqual(await bob_socket.receive_json_from(timeout=2), {"type": "presence", "user_id": self.alice.pk, "online": False})
        await bob_socket.disconnect()

    def test_block_prevents_new_conversations_and_message_delivery(self):
        from apps.moderation.models import UserRelation
        UserRelation.objects.create(owner=self.alice, target=self.outsider, kind=UserRelation.Kind.BLOCK)
        self.client.force_authenticate(self.outsider)
        created = self.client.post("/api/v1/conversations/", {"participant_ids": [self.alice.pk]}, format="json")
        self.assertEqual(created.status_code, 403)
        self.client.force_authenticate(self.bob)
        UserRelation.objects.create(owner=self.bob, target=self.alice, kind=UserRelation.Kind.BLOCK)
        sent = self.client.post("/api/v1/messages/", {"conversation": self.conversation.pk, "body": "This must not arrive"}, format="json")
        self.assertEqual(sent.status_code, 403)
        self.assertFalse(Message.objects.filter(body="This must not arrive").exists())

    def test_message_creates_a_persistent_notification_for_recipients(self):
        from apps.core.models import Notification
        self.client.force_authenticate(self.alice)
        response = self.client.post("/api/v1/messages/", {"conversation": self.conversation.pk, "body": "A message with a notification"}, format="json")
        self.assertEqual(response.status_code, 201)
        self.assertTrue(Notification.objects.filter(recipient=self.bob, actor=self.alice, kind="message", target_id=str(self.conversation.pk)).exists())
