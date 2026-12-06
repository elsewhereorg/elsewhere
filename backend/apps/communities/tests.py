from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from .models import World, Membership, Channel, Discussion, Question


class CommunityVisibilityTests(TestCase):
    def setUp(self):
        User = get_user_model()
        self.owner = User.objects.create_user(username="owner", email="owner@example.test", handle="owner", password="a-long-test-password")
        self.member = User.objects.create_user(username="member", email="member@example.test", handle="member", password="a-long-test-password")
        self.outsider = User.objects.create_user(username="outsider", email="outsider@example.test", handle="outsider", password="a-long-test-password")
        self.private_world = World.objects.create(name="Private Space", slug="private-space", description="Private", owner=self.owner, visibility=World.Visibility.PRIVATE)
        Membership.objects.create(world=self.private_world, user=self.owner, role=Membership.Role.OWNER)
        self.private_channel = Channel.objects.create(world=self.private_world, name="private-room")
        self.private_discussion = Discussion.objects.create(world=self.private_world, author=self.owner, title="Private thread", body="Secret")
        Question.objects.create(world=self.private_world, author=self.owner, title="Private question")
        self.client = APIClient()

    def test_private_world_and_content_are_hidden_from_anonymous_users(self):
        self.assertEqual(self.client.get("/api/v1/worlds/").data["count"], 0)
        self.assertEqual(self.client.get("/api/v1/discussions/").data["count"], 0)
        self.assertEqual(self.client.get("/api/v1/questions/").data["count"], 0)
        self.assertEqual(self.client.get("/api/v1/channels/").data["count"], 0)

    def test_private_world_and_content_are_visible_to_members_only(self):
        Membership.objects.create(world=self.private_world, user=self.member)
        self.client.force_authenticate(self.member)
        self.assertEqual(self.client.get("/api/v1/worlds/").data["count"], 1)
        self.assertEqual(self.client.get("/api/v1/discussions/").data["count"], 1)
        self.assertEqual(self.client.get("/api/v1/questions/").data["count"], 1)
        self.assertEqual(self.client.get("/api/v1/channels/").data["count"], 1)
        self.client.force_authenticate(self.outsider)
        self.assertEqual(self.client.get("/api/v1/worlds/").data["count"], 0)
        self.assertEqual(self.client.get("/api/v1/discussions/").data["count"], 0)
        self.assertEqual(self.client.get("/api/v1/questions/").data["count"], 0)
        self.assertEqual(self.client.get("/api/v1/channels/").data["count"], 0)

    def test_non_members_cannot_join_a_private_world_by_guessing_its_slug(self):
        self.client.force_authenticate(self.outsider)
        response = self.client.post(f"/api/v1/worlds/{self.private_world.slug}/join/")
        self.assertEqual(response.status_code, 404)
        self.assertFalse(Membership.objects.filter(world=self.private_world, user=self.outsider).exists())

    def test_owner_can_create_world_and_becomes_owner_member(self):
        self.client.force_authenticate(self.owner)
        response = self.client.post("/api/v1/worlds/", {"name": "New Corner", "description": "A real community", "rules": "Be kind and constructive.", "accent": "stone", "visibility": "public"}, format="json")
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.data["rules"], "Be kind and constructive.")
        self.assertEqual(response.data["accent"], "stone")
        world = World.objects.get(pk=response.data["id"])
        self.assertTrue(world.memberships.filter(user=self.owner, role=Membership.Role.OWNER).exists())

    def test_world_owner_can_update_branding_and_rules_but_non_owners_cannot(self):
        self.client.force_authenticate(self.owner)
        updated = self.client.patch(f"/api/v1/worlds/{self.private_world.slug}/", {"rules": "Keep discussions thoughtful.", "accent": "clay"}, format="json")
        self.assertEqual(updated.status_code, 200)
        self.assertEqual(updated.data["accent"], "clay")
        self.client.force_authenticate(self.outsider)
        denied = self.client.patch(f"/api/v1/worlds/{self.private_world.slug}/", {"rules": "Hijacked"}, format="json")
        self.assertEqual(denied.status_code, 404)

    def test_world_names_that_slugify_the_same_still_create_distinct_worlds(self):
        self.client.force_authenticate(self.owner)
        first = self.client.post("/api/v1/worlds/", {"name": "A New Place", "description": "First"}, format="json")
        second = self.client.post("/api/v1/worlds/", {"name": "A New Place!", "description": "Second"}, format="json")
        self.assertEqual(first.status_code, 201)
        self.assertEqual(second.status_code, 201)
        self.assertNotEqual(first.data["slug"], second.data["slug"])

    def test_question_can_be_created_answered_and_accepted(self):
        self.client.force_authenticate(self.owner)
        question = self.client.post("/api/v1/questions/", {"title": "How does this work?", "body": "Some useful context."}, format="json")
        self.assertEqual(question.status_code, 201)
        self.client.force_authenticate(self.member)
        answer = self.client.post(f"/api/v1/questions/{question.data['id']}/answer/", {"body": "Here is a real answer."}, format="json")
        self.assertEqual(answer.status_code, 201)
        self.client.force_authenticate(self.owner)
        accepted = self.client.post(f"/api/v1/questions/{question.data['id']}/accept-answer/", {"answer": answer.data["id"]}, format="json")
        self.assertEqual(accepted.status_code, 200)
        self.assertTrue(accepted.data["is_accepted"])

    def test_answers_can_be_voted_on_and_votes_toggle(self):
        question = Question.objects.create(author=self.owner, title="Vote question")
        from .models import Answer, AnswerVote
        answer = Answer.objects.create(question=question, author=self.member, body="A useful answer")
        self.client.force_authenticate(self.owner)
        path = f"/api/v1/questions/{question.pk}/vote-answer/"
        up = self.client.post(path, {"answer": answer.pk, "value": 1}, format="json")
        self.assertEqual(up.data, {"viewer_vote": 1, "vote_score": 1})
        removed = self.client.post(path, {"answer": answer.pk, "value": 1}, format="json")
        self.assertEqual(removed.data, {"viewer_vote": 0, "vote_score": 0})
        self.assertFalse(AnswerVote.objects.filter(answer=answer).exists())

    def test_authors_can_manage_their_answers_through_the_studio_endpoint(self):
        from .models import Answer
        question = Question.objects.create(author=self.owner, title="Studio answer management")
        answer = Answer.objects.create(question=question, author=self.member, body="My answer")
        self.client.force_authenticate(self.member)
        listing = self.client.get(f"/api/v1/answers/?author={self.member.id}")
        self.assertEqual(listing.status_code, 200)
        self.assertEqual([item["id"] for item in listing.data["results"]], [answer.id])
        updated = self.client.patch(f"/api/v1/answers/{answer.id}/", {"body": "Updated answer"}, format="json")
        self.assertEqual(updated.status_code, 200)
        self.assertEqual(updated.data["question_title"], "Studio answer management")
        answer.refresh_from_db()
        self.assertEqual(answer.body, "Updated answer")
        self.client.force_authenticate(self.outsider)
        self.assertEqual(self.client.patch(f"/api/v1/answers/{answer.id}/", {"body": "Hijacked"}, format="json").status_code, 404)
        self.assertEqual(self.client.delete(f"/api/v1/answers/{answer.id}/").status_code, 404)

    def test_discussion_author_can_edit_and_delete_their_own_thread(self):
        world = World.objects.create(name="Public Studio World", slug="public-studio-world", description="Public", owner=self.owner)
        Membership.objects.create(world=world, user=self.owner, role=Membership.Role.OWNER)
        discussion = Discussion.objects.create(world=world, author=self.owner, title="Original", body="First draft")
        self.client.force_authenticate(self.owner)
        updated = self.client.patch(f"/api/v1/discussions/{discussion.id}/", {"title": "Revised", "body": "Updated"}, format="json")
        self.assertEqual(updated.status_code, 200)
        discussion.refresh_from_db()
        self.assertEqual(discussion.title, "Revised")
        self.assertEqual(self.client.delete(f"/api/v1/discussions/{discussion.id}/").status_code, 204)

    def test_question_creation_cannot_target_a_private_world_without_membership(self):
        self.client.force_authenticate(self.outsider)
        response = self.client.post("/api/v1/questions/", {"title": "Attempt", "world": self.private_world.pk}, format="json")
        self.assertEqual(response.status_code, 403)

    def test_question_cannot_be_moved_into_a_private_world_by_editing_it(self):
        open_world = World.objects.create(name="Open Space", slug="open-space", description="Open", owner=self.owner, visibility=World.Visibility.PUBLIC)
        question = Question.objects.create(world=open_world, author=self.outsider, title="Original")
        self.client.force_authenticate(self.outsider)
        moved = self.client.patch(f"/api/v1/questions/{question.pk}/", {"world": self.private_world.pk}, format="json")
        self.assertEqual(moved.status_code, 400)
        self.assertIn("moved", str(moved.data["world"]))
        question.refresh_from_db()
        self.assertEqual(question.world_id, open_world.pk)
        retitled = self.client.patch(f"/api/v1/questions/{question.pk}/", {"title": "Retitled"}, format="json")
        self.assertEqual(retitled.status_code, 200)

    def test_discussion_replies_are_persisted_and_returned(self):
        Membership.objects.create(world=self.private_world, user=self.member)
        discussion = Discussion.objects.create(world=self.private_world, author=self.owner, title="Thread", body="Start")
        self.client.force_authenticate(self.member)
        response = self.client.post(f"/api/v1/discussions/{discussion.pk}/reply/", {"body": "A reply"}, format="json")
        self.assertEqual(response.status_code, 201)
        listed = self.client.get("/api/v1/discussions/")
        self.assertEqual(listed.data["results"][0]["replies"][0]["body"], "A reply")

    def test_discussion_votes_toggle_and_change_direction(self):
        self.client.force_authenticate(self.member)
        Membership.objects.create(world=self.private_world, user=self.member)
        path = f"/api/v1/discussions/{self.private_discussion.pk}/vote/"
        up = self.client.post(path, {"value": 1}, format="json")
        self.assertEqual(up.data, {"viewer_vote": 1, "vote_score": 1})
        down = self.client.post(path, {"value": -1}, format="json")
        self.assertEqual(down.data, {"viewer_vote": -1, "vote_score": -1})
        removed = self.client.post(path, {"value": -1}, format="json")
        self.assertEqual(removed.data, {"viewer_vote": 0, "vote_score": 0})

    def test_discussion_replies_support_nesting_and_reject_cross_thread_parent(self):
        Membership.objects.create(world=self.private_world, user=self.member)
        other = Discussion.objects.create(world=self.private_world, author=self.owner, title="Other", body="Other thread")
        self.client.force_authenticate(self.member)
        root = self.client.post(f"/api/v1/discussions/{self.private_discussion.pk}/reply/", {"body": "Root"}, format="json")
        nested = self.client.post(f"/api/v1/discussions/{self.private_discussion.pk}/reply/", {"body": "Nested", "parent": root.data["id"]}, format="json")
        self.assertEqual(nested.status_code, 201)
        wrong_thread = self.client.post(f"/api/v1/discussions/{other.pk}/reply/", {"body": "Wrong parent", "parent": root.data["id"]}, format="json")
        self.assertEqual(wrong_thread.status_code, 400)
        listed = self.client.get("/api/v1/discussions/")
        thread = next(item for item in listed.data["results"] if item["id"] == self.private_discussion.pk)
        self.assertEqual(thread["replies"][0]["children"][0]["body"], "Nested")
