from datetime import timedelta

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.core.models import Notification

from .models import Announcement, Channel, Membership, Question, Answer, World, WorldEvent


def make_user(handle, **extra):
    return get_user_model().objects.create_user(
        username=handle, email=f"{handle}@example.test", handle=handle, password="a-long-test-password", **extra,
    )


class WorldManagementTests(TestCase):
    def setUp(self):
        self.owner = make_user("owner")
        self.mod = make_user("mod")
        self.member = make_user("member")
        self.outsider = make_user("outsider")
        self.world = World.objects.create(name="Gardeners", description="Plants", owner=self.owner)
        Membership.objects.create(world=self.world, user=self.owner, role=Membership.Role.OWNER)
        Membership.objects.create(world=self.world, user=self.mod, role=Membership.Role.MODERATOR)
        Membership.objects.create(world=self.world, user=self.member)
        self.client = APIClient()
        self.base = f"/api/v1/worlds/{self.world.slug}"

    def as_user(self, user):
        self.client.force_authenticate(user)
        return self.client

    def test_members_are_listed_owner_first_with_viewer_role(self):
        response = self.as_user(self.member).get(f"{self.base}/members/")
        self.assertEqual(response.status_code, 200)
        handles = [item["user"]["handle"] for item in response.data["results"]]
        self.assertEqual(handles, ["owner", "mod", "member"])
        self.assertEqual(response.data["viewer_role"], "member")

    def test_private_world_members_are_hidden_from_outsiders(self):
        self.world.visibility = World.Visibility.PRIVATE
        self.world.save()
        self.assertIn(self.as_user(self.outsider).get(f"{self.base}/members/").status_code, {403, 404})

    def test_only_owner_changes_roles_and_promotion_notifies(self):
        url = f"{self.base}/members/{self.member.pk}/"
        self.assertEqual(self.as_user(self.mod).patch(url, {"role": "moderator"}, format="json").status_code, 403)
        response = self.as_user(self.owner).patch(url, {"role": "moderator"}, format="json")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["role"], "moderator")
        self.assertTrue(Notification.objects.filter(recipient=self.member, kind="world_role").exists())

    def test_owner_role_cannot_be_changed_or_removed(self):
        url = f"{self.base}/members/{self.owner.pk}/"
        self.assertEqual(self.as_user(self.owner).patch(url, {"role": "member"}, format="json").status_code, 403)
        self.assertEqual(self.as_user(self.owner).delete(url).status_code, 403)

    def test_moderators_remove_members_but_not_other_moderators(self):
        other_mod = make_user("othermod")
        Membership.objects.create(world=self.world, user=other_mod, role=Membership.Role.MODERATOR)
        self.assertEqual(self.as_user(self.mod).delete(f"{self.base}/members/{other_mod.pk}/").status_code, 403)
        self.assertEqual(self.as_user(self.mod).delete(f"{self.base}/members/{self.member.pk}/").status_code, 204)
        self.assertFalse(Membership.objects.filter(world=self.world, user=self.member).exists())

    def test_members_cannot_manage(self):
        self.assertEqual(self.as_user(self.member).delete(f"{self.base}/members/{self.mod.pk}/").status_code, 403)
        starts = (timezone.now() + timedelta(days=1)).isoformat()
        self.assertEqual(self.as_user(self.member).post(f"{self.base}/events/", {"title": "Swap", "starts_at": starts}, format="json").status_code, 403)
        self.assertEqual(self.as_user(self.member).post(f"{self.base}/announcements/", {"title": "Hi", "body": "x"}, format="json").status_code, 403)

    def test_event_lifecycle_and_rsvp(self):
        starts = timezone.now() + timedelta(days=2)
        created = self.as_user(self.mod).post(f"{self.base}/events/", {"title": "Seed swap", "starts_at": starts.isoformat(), "ends_at": (starts + timedelta(hours=2)).isoformat(), "location": "Library"}, format="json")
        self.assertEqual(created.status_code, 201)
        event_id = created.data["id"]
        rsvp = self.as_user(self.member).post(f"{self.base}/events/{event_id}/rsvp/", {"response": "going"}, format="json")
        self.assertEqual(rsvp.data["going_count"], 1)
        self.assertEqual(rsvp.data["viewer_response"], "going")
        self.assertEqual(self.as_user(self.outsider).post(f"{self.base}/events/{event_id}/rsvp/", {}, format="json").status_code, 403)
        listing = self.as_user(self.member).get(f"{self.base}/events/")
        self.assertEqual([item["title"] for item in listing.data["results"]], ["Seed swap"])
        cleared = self.as_user(self.member).delete(f"{self.base}/events/{event_id}/rsvp/")
        self.assertIsNone(cleared.data["viewer_response"])
        self.assertEqual(self.as_user(self.mod).delete(f"{self.base}/events/{event_id}/").status_code, 204)

    def test_events_must_end_after_they_start(self):
        starts = timezone.now() + timedelta(days=2)
        response = self.as_user(self.owner).post(f"{self.base}/events/", {"title": "Bad", "starts_at": starts.isoformat(), "ends_at": (starts - timedelta(hours=1)).isoformat()}, format="json")
        self.assertEqual(response.status_code, 400)

    def test_past_events_are_hidden_unless_asked_for(self):
        WorldEvent.objects.create(world=self.world, title="Last year", starts_at=timezone.now() - timedelta(days=300), ends_at=timezone.now() - timedelta(days=299))
        self.assertEqual(self.as_user(self.member).get(f"{self.base}/events/").data["results"], [])
        self.assertEqual(len(self.as_user(self.member).get(f"{self.base}/events/?when=all").data["results"]), 1)

    def test_announcement_notifies_members_but_not_author(self):
        response = self.as_user(self.owner).post(f"{self.base}/announcements/", {"title": "Spring meetup", "body": "Details soon"}, format="json")
        self.assertEqual(response.status_code, 201)
        recipients = set(Notification.objects.filter(kind="announcement").values_list("recipient__handle", flat=True))
        self.assertEqual(recipients, {"mod", "member"})
        self.assertEqual(Announcement.objects.count(), 1)

    def test_announcement_channel_is_restricted_to_staff(self):
        channel = Channel.objects.create(world=self.world, name="news", is_announcement=True)
        payload = {"world": self.world.pk, "channel": channel.pk, "title": "Hello", "body": "From a member"}
        self.assertEqual(self.as_user(self.member).post("/api/v1/discussions/", payload, format="json").status_code, 403)
        self.assertEqual(self.as_user(self.mod).post("/api/v1/discussions/", payload, format="json").status_code, 201)


class AcceptedAnswerNotificationTests(TestCase):
    def test_accepting_an_answer_notifies_its_author_once(self):
        asker = make_user("asker")
        helper = make_user("helper")
        question = Question.objects.create(author=asker, title="How?")
        answer = Answer.objects.create(question=question, author=helper, body="Like this")
        client = APIClient()
        client.force_authenticate(asker)
        for _ in range(2):
            self.assertEqual(client.post(f"/api/v1/questions/{question.pk}/accept-answer/", {"answer": answer.pk}, format="json").status_code, 200)
        self.assertEqual(Notification.objects.filter(recipient=helper, kind="answer_accepted").count(), 1)
