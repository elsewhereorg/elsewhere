from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient
from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils import timezone

from apps.federation.models import Follow
from apps.communities.models import World, Membership
from .models import Post, Moment, BlogArticle, BlogProfile


class PostAPITests(TestCase):
    def setUp(self):
        User = get_user_model()
        self.author = User.objects.create_user(
            username="author", email="author@example.test", handle="author",
            password="a-long-test-password",
        )
        self.reader = User.objects.create_user(
            username="reader", email="reader@example.test", handle="reader",
            password="a-long-test-password",
        )
        self.client = APIClient()

    def test_public_post_is_readable_and_contains_author_profile(self):
        post = Post.objects.create(author=self.author, body="A public post.")
        response = self.client.get("/api/v1/posts/")
        self.assertEqual(response.status_code, 200)
        item = response.data["results"][0]
        self.assertEqual(item["id"], post.id)
        self.assertEqual(item["author"]["handle"], "author")
        self.assertEqual(item["like_count"], 0)
        self.assertFalse(item["liked"])

    def test_post_detail_serializes_the_signed_in_users_persisted_like(self):
        from .models import PostReaction
        post = Post.objects.create(author=self.author, body="Remember my like")
        PostReaction.objects.create(post=post, user=self.reader, kind="like")
        self.client.force_authenticate(self.reader)
        response = self.client.get(f"/api/v1/posts/{post.pk}/")
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.data["liked"])
        self.assertEqual(response.data["like_count"], 1)

    def test_followers_only_post_is_not_visible_to_non_followers(self):
        post = Post.objects.create(author=self.author, body="Followers only.", visibility=Post.Visibility.FOLLOWERS)
        self.assertEqual(self.client.get("/api/v1/posts/").data["count"], 0)
        self.client.force_authenticate(self.reader)
        self.assertEqual(self.client.get("/api/v1/posts/").data["count"], 0)
        Follow.objects.create(follower=self.reader, following=self.author, accepted=True)
        response = self.client.get("/api/v1/posts/")
        self.assertEqual(response.data["count"], 1)
        self.assertEqual(response.data["results"][0]["id"], post.id)

    def test_private_post_is_only_visible_to_its_author(self):
        Post.objects.create(author=self.author, body="Private.", visibility=Post.Visibility.PRIVATE)
        self.client.force_authenticate(self.reader)
        self.assertEqual(self.client.get("/api/v1/posts/").data["count"], 0)
        self.client.force_authenticate(self.author)
        self.assertEqual(self.client.get("/api/v1/posts/").data["count"], 1)

    def test_authenticated_user_can_create_a_persistent_post(self):
        self.client.force_authenticate(self.author)
        response = self.client.post("/api/v1/posts/", {"body": "Persist this post."}, format="json")
        self.assertEqual(response.status_code, 201)
        self.assertTrue(Post.objects.filter(author=self.author, body="Persist this post.").exists())
        self.assertEqual(response.data["author"]["handle"], "author")

    def test_post_author_can_edit_and_delete_their_post(self):
        post = Post.objects.create(author=self.author, body="Original text")
        self.client.force_authenticate(self.author)
        updated = self.client.patch(f"/api/v1/posts/{post.pk}/", {"body": "Edited text", "visibility": Post.Visibility.FOLLOWERS}, format="json")
        self.assertEqual(updated.status_code, 200)
        post.refresh_from_db()
        self.assertEqual(post.body, "Edited text")
        self.assertEqual(post.visibility, Post.Visibility.FOLLOWERS)
        deleted = self.client.delete(f"/api/v1/posts/{post.pk}/")
        self.assertEqual(deleted.status_code, 204)
        self.assertFalse(Post.objects.filter(pk=post.pk).exists())

    def test_non_author_cannot_edit_or_delete_a_post(self):
        post = Post.objects.create(author=self.author, body="Author-owned")
        self.client.force_authenticate(self.reader)
        updated = self.client.patch(f"/api/v1/posts/{post.pk}/", {"body": "Hijacked"}, format="json")
        self.assertEqual(updated.status_code, 403)
        deleted = self.client.delete(f"/api/v1/posts/{post.pk}/")
        self.assertEqual(deleted.status_code, 403)
        post.refresh_from_db()
        self.assertEqual(post.body, "Author-owned")

    def test_post_detail_exposes_public_reply_count_and_replies_can_be_created(self):
        root = Post.objects.create(author=self.author, body="Start a conversation")
        self.client.force_authenticate(self.reader)
        created = self.client.post("/api/v1/posts/", {"body": "A thoughtful reply", "reply_to": root.pk}, format="json")
        self.assertEqual(created.status_code, 201)
        self.assertEqual(created.data["reply_to"], root.pk)
        detail = self.client.get(f"/api/v1/posts/{root.pk}/")
        self.assertEqual(detail.status_code, 200)
        self.assertEqual(detail.data["reply_count"], 1)
        replies = self.client.get(f"/api/v1/posts/?reply_to={root.pk}")
        self.assertEqual(replies.data["count"], 1)
        self.assertEqual(replies.data["results"][0]["body"], "A thoughtful reply")

    def test_post_feed_supports_for_you_and_following_timelines(self):
        Post.objects.create(author=self.author, body="Author post")
        Post.objects.create(author=self.reader, body="Reader post")
        outsider = get_user_model().objects.create_user(username="outsider", email="outsider@example.test", handle="outsider", password="a-long-test-password")
        Post.objects.create(author=outsider, body="Outsider post")
        anonymous = self.client.get("/api/v1/posts/feed/?timeline=for-you")
        self.assertEqual(anonymous.data["count"], 3)
        self.assertEqual(self.client.get("/api/v1/posts/feed/?timeline=following").status_code, 401)
        self.client.force_authenticate(self.reader)
        for_you = self.client.get("/api/v1/posts/feed/?timeline=for-you")
        self.assertEqual(for_you.data["count"], 2)
        self.assertNotIn(self.reader.pk, {item["author"]["id"] for item in for_you.data["results"]})
        followed = self.client.post("/api/v1/follows/", {"following": self.author.pk}, format="json")
        self.assertEqual(followed.status_code, 201)
        self.assertTrue(followed.data["accepted"])
        Post.objects.create(author=self.author, body="Followers-only post", visibility=Post.Visibility.FOLLOWERS)
        Post.objects.create(author=self.reader, body="Private reader post", visibility=Post.Visibility.PRIVATE)
        timeline = self.client.get("/api/v1/posts/feed/?timeline=following")
        self.assertEqual(timeline.data["count"], 2)
        self.assertEqual({item["body"] for item in timeline.data["results"]}, {"Author post", "Followers-only post"})

    def test_for_you_ranks_posts_using_topics_from_liked_content(self):
        from .models import PostReaction
        Post.objects.create(author=self.author, body="A guide to #python programming")
        Post.objects.create(author=self.author, body="A guide to watercolor painting")
        liked = Post.objects.create(author=self.author, body="I enjoy #python and programming")
        PostReaction.objects.create(post=liked, user=self.reader, kind="like")
        self.client.force_authenticate(self.reader)
        results = self.client.get("/api/v1/posts/feed/?timeline=for-you").data["results"]
        bodies = [item["body"] for item in results]
        self.assertLess(bodies.index("A guide to #python programming"), bodies.index("A guide to watercolor painting"))

    def test_recommendation_controls_hide_posts_authors_and_muted_topics_and_can_be_undone(self):
        from .models import RecommendationControl
        first = Post.objects.create(author=self.author, body="A guide to #photography")
        second = Post.objects.create(author=self.author, body="A guide to gardening")
        outsider = get_user_model().objects.create_user(username="creator", email="creator@example.test", handle="creator", password="a-long-test-password")
        third = Post.objects.create(author=outsider, body="Another photography post")
        self.client.force_authenticate(self.reader)
        response = self.client.post("/api/v1/recommendation-controls/", {"kind": "not_interested", "post": first.pk}, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        self.assertNotIn(first.pk, {item["id"] for item in self.client.get("/api/v1/posts/feed/?timeline=for-you").data["results"]})
        self.assertEqual(self.client.delete(f"/api/v1/recommendation-controls/{response.data['id']}/").status_code, 204)
        self.assertIn(first.pk, {item["id"] for item in self.client.get("/api/v1/posts/feed/?timeline=for-you").data["results"]})
        Follow.objects.create(follower=self.reader, following=outsider, accepted=True)
        self.client.post("/api/v1/recommendation-controls/", {"kind": "hide_author", "author": outsider.pk}, format="json")
        results = self.client.get("/api/v1/posts/feed/?timeline=for-you").data["results"]
        self.assertNotIn(outsider.pk, {item["author"]["id"] for item in results})
        following_results = self.client.get("/api/v1/posts/feed/?timeline=following").data["results"]
        self.assertIn(third.pk, {item["id"] for item in following_results})
        self.client.post("/api/v1/recommendation-controls/", {"kind": "mute_topic", "topic": "photography"}, format="json")
        results = self.client.get("/api/v1/posts/feed/?timeline=for-you").data["results"]
        self.assertNotIn(first.pk, {item["id"] for item in results})
        self.assertNotIn(third.pk, {item["id"] for item in results})
        self.assertIn(second.pk, {item["id"] for item in results})
        self.assertEqual(RecommendationControl.objects.filter(user=self.reader).count(), 2)

    def test_recommendation_controls_require_valid_targets(self):
        self.client.force_authenticate(self.reader)
        self.assertEqual(self.client.post("/api/v1/recommendation-controls/", {"kind": "not_interested", "post": 99999}, format="json").status_code, 400)
        self.assertEqual(self.client.post("/api/v1/recommendation-controls/", {"kind": "hide_author", "author": self.reader.pk}, format="json").status_code, 400)
        self.assertEqual(self.client.post("/api/v1/recommendation-controls/", {"kind": "mute_topic", "topic": "x"}, format="json").status_code, 400)

    def test_user_cannot_reply_to_a_post_they_cannot_view(self):
        private = Post.objects.create(author=self.author, body="Private post", visibility=Post.Visibility.PRIVATE)
        self.client.force_authenticate(self.reader)
        response = self.client.post("/api/v1/posts/", {"body": "A reply", "reply_to": private.pk}, format="json")
        self.assertEqual(response.status_code, 403)

    def test_reply_inherits_followers_only_visibility_instead_of_becoming_public(self):
        root = Post.objects.create(author=self.author, body="Followers-only context", visibility=Post.Visibility.FOLLOWERS)
        Follow.objects.create(follower=self.reader, following=self.author, accepted=True)
        self.client.force_authenticate(self.reader)
        response = self.client.post("/api/v1/posts/", {
            "body": "A reply that must stay private to followers",
            "reply_to": root.pk,
            "visibility": Post.Visibility.PUBLIC,
        }, format="json")
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.data["visibility"], Post.Visibility.FOLLOWERS)
        self.client.force_authenticate(user=None)
        self.assertEqual(self.client.get("/api/v1/posts/").data["count"], 0)
        self.client.force_authenticate(self.reader)
        self.assertEqual(self.client.get(f"/api/v1/posts/?reply_to={root.pk}").data["count"], 1)

    def test_user_cannot_publish_into_a_private_world_without_membership(self):
        world = World.objects.create(name="Private corner", slug="private-corner", description="Private", owner=self.author, visibility=World.Visibility.PRIVATE)
        self.client.force_authenticate(self.reader)
        denied = self.client.post("/api/v1/posts/", {"body": "Attempted post", "world": world.pk}, format="json")
        self.assertEqual(denied.status_code, 403)
        Membership.objects.create(world=world, user=self.reader)
        allowed = self.client.post("/api/v1/posts/", {"body": "Member post", "world": world.pk}, format="json")
        self.assertEqual(allowed.status_code, 201)

    def test_blocked_and_muted_authors_are_hidden_from_blog_listing(self):
        from apps.moderation.models import UserRelation
        BlogArticle.objects.create(author=self.author, title="Hidden article", slug="hidden-article", body="Hidden", status=BlogArticle.Status.PUBLISHED)
        self.client.force_authenticate(self.reader)
        UserRelation.objects.create(owner=self.author, target=self.reader, kind=UserRelation.Kind.BLOCK)
        self.assertEqual(self.client.get("/api/v1/blogs/").data["count"], 0)
        UserRelation.objects.filter(owner=self.author, target=self.reader).delete()
        UserRelation.objects.create(owner=self.reader, target=self.author, kind=UserRelation.Kind.MUTE)
        self.assertEqual(self.client.get("/api/v1/blogs/").data["count"], 0)

    def test_authenticated_user_can_publish_a_moment_with_expiration(self):
        self.client.force_authenticate(self.author)
        upload = SimpleUploadedFile("moment.jpg", b"\xff\xd8\xff\xe0 minimal jpeg header for tests", content_type="image/jpeg")
        response = self.client.post("/api/v1/moments/", {"media": upload, "caption": "A moment", "alt_text": "A test image", "kind": "story"}, format="multipart")
        self.assertEqual(response.status_code, 201)
        moment = Moment.objects.get(pk=response.data["id"])
        self.assertEqual(moment.media_type, "image")
        self.assertGreater(moment.expires_at, timezone.now())

    def test_studio_moment_management_includes_expired_owned_moments_only(self):
        expired = Moment.objects.create(author=self.author, media=SimpleUploadedFile("expired.jpg", b"expired", content_type="image/jpeg"), expires_at=timezone.now() - timezone.timedelta(hours=1))
        other_expired = Moment.objects.create(author=self.reader, media=SimpleUploadedFile("other.jpg", b"other", content_type="image/jpeg"), expires_at=timezone.now() - timezone.timedelta(hours=1))
        self.client.force_authenticate(self.author)
        response = self.client.get(f"/api/v1/moments/?author={self.author.id}")
        self.assertEqual(response.data["count"], 1)
        self.assertEqual(response.data["results"][0]["id"], expired.id)
        self.assertNotEqual(response.data["results"][0]["id"], other_expired.id)

    def test_deleting_owned_moment_removes_its_uploaded_media(self):
        moment = Moment.objects.create(author=self.author, media=SimpleUploadedFile("delete-me.jpg", b"temporary media", content_type="image/jpeg"))
        storage = moment.media.storage
        media_name = moment.media.name
        self.assertTrue(storage.exists(media_name))
        self.client.force_authenticate(self.author)
        response = self.client.delete(f"/api/v1/moments/{moment.pk}/")
        self.assertEqual(response.status_code, 204)
        self.assertFalse(storage.exists(media_name))

    def test_studio_blog_profile_is_private_to_its_owner_and_persists_appearance(self):
        self.client.force_authenticate(self.author)
        created = self.client.post("/api/v1/studio/blogs/", {"title": "Author's Blog"}, format="json")
        self.assertEqual(created.status_code, 201)
        self.assertTrue(created.data["slug"])
        updated = self.client.patch(f"/api/v1/studio/blogs/{created.data['slug']}/", {"title": "Field Notes", "description": "Writing about useful things.", "accent": "stone"}, format="json")
        self.assertEqual(updated.status_code, 200)
        self.assertEqual(updated.data["accent"], "stone")
        self.assertEqual(BlogProfile.objects.get(owner=self.author, slug=created.data["slug"]).title, "Field Notes")
        second = self.client.post("/api/v1/studio/blogs/", {"title": "Research Notes"}, format="json")
        self.assertEqual(second.status_code, 201)
        self.assertNotEqual(second.data["slug"], created.data["slug"])
        self.client.force_authenticate(self.reader)
        self.assertEqual(self.client.get("/api/v1/studio/blogs/").data["count"], 0)

    def test_public_blog_page_exposes_only_published_articles_and_saved_identity(self):
        profile = BlogProfile.objects.create(owner=self.author, title="Field Notes", description="A public publication", accent="stone")
        BlogArticle.objects.create(author=self.author, blog=profile, title="Published", slug="published", body="Visible", status=BlogArticle.Status.PUBLISHED)
        BlogArticle.objects.create(author=self.author, blog=profile, title="Draft", slug="draft", body="Private", status=BlogArticle.Status.DRAFT)
        response = self.client.get(f"/api/v1/blogs/by-handle/author/{profile.slug}/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["title"], "Field Notes")
        self.assertEqual([article["title"] for article in response.data["articles"]], ["Published"])
        legacy_response = self.client.get("/api/v1/blogs/by-handle/author/")
        self.assertEqual(legacy_response.status_code, 200)
        self.assertEqual(legacy_response.data["title"], "Field Notes")

    def test_article_cannot_be_assigned_to_another_users_blog(self):
        foreign_blog = BlogProfile.objects.create(owner=self.reader, title="Reader's Blog")
        self.client.force_authenticate(self.author)
        response = self.client.post("/api/v1/blogs/", {"blog": foreign_blog.id, "title": "Wrong blog", "body": "This must be rejected."}, format="json")
        self.assertEqual(response.status_code, 400)

    def test_blog_and_article_covers_validate_actual_image_content(self):
        self.client.force_authenticate(self.author)
        invalid_blog_cover = SimpleUploadedFile("cover.jpg", b"not an image", content_type="image/jpeg")
        blog_response = self.client.post("/api/v1/studio/blogs/", {"title": "Invalid cover blog", "cover": invalid_blog_cover}, format="multipart")
        self.assertEqual(blog_response.status_code, 400)
        self.assertFalse(BlogProfile.objects.filter(owner=self.author, title="Invalid cover blog").exists())

        invalid_article_cover = SimpleUploadedFile("cover.webp", b"not an image", content_type="image/webp")
        article_response = self.client.post("/api/v1/blogs/", {"title": "Invalid cover article", "body": "Body", "cover": invalid_article_cover}, format="multipart")
        self.assertEqual(article_response.status_code, 400)
        self.assertFalse(BlogArticle.objects.filter(author=self.author, title="Invalid cover article").exists())

    def test_blog_with_articles_cannot_be_deleted_until_articles_are_reassigned(self):
        profile = BlogProfile.objects.create(owner=self.author, title="Active Blog")
        BlogArticle.objects.create(author=self.author, blog=profile, title="Keep me", slug="keep-me", body="Preserve this.")
        self.client.force_authenticate(self.author)
        response = self.client.delete(f"/api/v1/studio/blogs/{profile.slug}/")
        self.assertEqual(response.status_code, 400)
        self.assertTrue(BlogProfile.objects.filter(pk=profile.pk).exists())
        self.assertTrue(BlogArticle.objects.filter(slug="keep-me", blog=profile).exists())

    def test_deleting_owned_article_removes_its_cover_file(self):
        article = BlogArticle.objects.create(author=self.author, title="Remove cover", slug="remove-cover", body="Body", cover=SimpleUploadedFile("article-cover.png", b"temporary cover"))
        storage = article.cover.storage
        cover_name = article.cover.name
        self.assertTrue(storage.exists(cover_name))
        self.client.force_authenticate(self.author)
        response = self.client.delete("/api/v1/blogs/remove-cover/")
        self.assertEqual(response.status_code, 204)
        self.assertFalse(storage.exists(cover_name))

    def test_moment_upload_rejects_unapproved_file_types(self):
        self.client.force_authenticate(self.author)
        upload = SimpleUploadedFile("payload.svg", b"<svg/>", content_type="image/svg+xml")
        response = self.client.post("/api/v1/moments/", {"media": upload}, format="multipart")
        self.assertEqual(response.status_code, 400)

    def test_moment_visibility_is_enforced_for_public_followers_and_private_content(self):
        public = Moment.objects.create(author=self.author, media=SimpleUploadedFile("public.jpg", b"public", content_type="image/jpeg"))
        followers = Moment.objects.create(author=self.author, media=SimpleUploadedFile("followers.jpg", b"followers", content_type="image/jpeg"), visibility=Moment.Visibility.FOLLOWERS)
        private = Moment.objects.create(author=self.author, media=SimpleUploadedFile("private.jpg", b"private", content_type="image/jpeg"), visibility=Moment.Visibility.PRIVATE)

        anonymous = self.client.get("/api/v1/moments/")
        self.assertEqual([item["id"] for item in anonymous.data["results"]], [public.id])

        self.client.force_authenticate(self.reader)
        self.assertEqual([item["id"] for item in self.client.get("/api/v1/moments/").data["results"]], [public.id])
        Follow.objects.create(follower=self.reader, following=self.author, accepted=True)
        self.assertEqual({item["id"] for item in self.client.get("/api/v1/moments/").data["results"]}, {public.id, followers.id})

        self.client.force_authenticate(self.author)
        self.assertEqual({item["id"] for item in self.client.get("/api/v1/moments/").data["results"]}, {public.id, followers.id, private.id})

    def test_blog_can_be_saved_as_draft_then_published(self):
        self.client.force_authenticate(self.author)
        response = self.client.post("/api/v1/blogs/", {"title": "A real article", "body": "First line\\nSecond line", "status": "draft"}, format="json")
        self.assertEqual(response.status_code, 201)
        article = BlogArticle.objects.get(pk=response.data["id"])
        self.assertIsNotNone(article.blog_id)
        self.assertEqual(article.status, BlogArticle.Status.DRAFT)
        self.assertIsNone(article.published_at)
        response = self.client.patch(f"/api/v1/blogs/{article.slug}/", {"status": "published"}, format="json")
        self.assertEqual(response.status_code, 200)
        article.refresh_from_db()
        self.assertIsNotNone(article.published_at)

    def test_same_author_can_publish_articles_with_duplicate_titles(self):
        self.client.force_authenticate(self.author)
        first = self.client.post("/api/v1/blogs/", {"title": "Repeated title", "body": "First"}, format="json")
        second = self.client.post("/api/v1/blogs/", {"title": "Repeated title", "body": "Second"}, format="json")
        self.assertEqual(first.status_code, 201)
        self.assertEqual(second.status_code, 201)
        self.assertNotEqual(first.data["slug"], second.data["slug"])

    def test_blog_article_can_be_scheduled_and_published_when_due(self):
        from datetime import timedelta
        from apps.publishing.tasks import publish_due_articles
        self.client.force_authenticate(self.author)
        future = timezone.now() + timedelta(hours=2)
        response = self.client.post("/api/v1/blogs/", {
            "title": "Scheduled article", "body": "This should publish later.",
            "status": "scheduled", "scheduled_at": future.isoformat(),
        }, format="json")
        self.assertEqual(response.status_code, 201)
        article = BlogArticle.objects.get(pk=response.data["id"])
        self.assertEqual(article.status, BlogArticle.Status.SCHEDULED)
        self.assertIsNone(article.published_at)
        article.scheduled_at = timezone.now() - timedelta(minutes=1)
        article.save(update_fields=["scheduled_at"])
        self.assertEqual(publish_due_articles(), 1)
        article.refresh_from_db()
        self.assertEqual(article.status, BlogArticle.Status.PUBLISHED)
        self.assertIsNotNone(article.published_at)
        self.assertIsNone(article.scheduled_at)

    def test_scheduling_requires_a_future_datetime(self):
        self.client.force_authenticate(self.author)
        response = self.client.post("/api/v1/blogs/", {
            "title": "Missing schedule", "body": "Body", "status": "scheduled",
        }, format="json")
        self.assertEqual(response.status_code, 400)


class MomentFeatureTests(TestCase):
    def setUp(self):
        from django.contrib.auth import get_user_model
        User = get_user_model()
        from rest_framework.test import APIClient
        from apps.federation.models import Follow
        self.Follow = Follow
        self.client = APIClient()
        self.author = User.objects.create_user(email="a@example.test", username="a", handle="author", password="Strong-Unique-Password-987!")
        self.fan = User.objects.create_user(email="f@example.test", username="f", handle="fan", password="Strong-Unique-Password-987!")
        self.stranger = User.objects.create_user(email="s@example.test", username="s", handle="stranger", password="Strong-Unique-Password-987!")

    def make(self, kind="post", **extra):
        return Moment.objects.create(author=self.author, kind=kind, media=SimpleUploadedFile("m.jpg", b"\xff\xd8\xff\xe0 jpeg", content_type="image/jpeg"), expires_at=timezone.now() + timezone.timedelta(hours=24) if kind == "story" else None, **extra)

    def upload(self, **fields):
        return self.client.post("/api/v1/moments/", {"media": SimpleUploadedFile("m.jpg", b"\xff\xd8\xff\xe0 jpeg", content_type="image/jpeg"), **fields}, format="multipart")

    def test_posts_do_not_expire_and_stories_do_and_client_cannot_choose(self):
        self.client.force_authenticate(self.author)
        post = self.upload(kind="post", expires_at="2020-01-01T00:00:00Z")
        story = self.upload(kind="story")
        self.assertIsNone(Moment.objects.get(pk=post.data["id"]).expires_at)
        self.assertGreater(Moment.objects.get(pk=story.data["id"]).expires_at, timezone.now())
        self.assertEqual(self.upload().status_code, 201)
        self.assertEqual(self.client.post("/api/v1/moments/", {"caption": "no media"}, format="multipart").status_code, 400)
        self.assertEqual(self.client.patch(f"/api/v1/moments/{post.data['id']}/", {"kind": "story"}, format="json").status_code, 400)

    def test_like_comment_and_counts(self):
        moment = self.make()
        self.client.force_authenticate(self.fan)
        self.assertEqual(self.client.post(f"/api/v1/moments/{moment.pk}/like/").data, {"liked": True, "like_count": 1})
        self.client.post(f"/api/v1/moments/{moment.pk}/like/")
        self.assertEqual(moment.likes.count(), 1)
        comment = self.client.post(f"/api/v1/moments/{moment.pk}/comments/", {"body": "  Lovely  "}, format="json")
        self.assertEqual((comment.status_code, comment.data["body"]), (201, "Lovely"))
        self.assertEqual(self.client.post(f"/api/v1/moments/{moment.pk}/comments/", {"body": "  "}, format="json").status_code, 400)
        detail = self.client.get(f"/api/v1/moments/{moment.pk}/").data
        self.assertEqual((detail["like_count"], detail["comment_count"], detail["liked"]), (1, 1, True))
        self.client.force_authenticate(self.stranger)
        self.assertEqual(self.client.delete(f"/api/v1/moments/{moment.pk}/comments/{comment.data['id']}/").status_code, 403)
        self.client.force_authenticate(self.author)
        self.assertEqual(self.client.delete(f"/api/v1/moments/{moment.pk}/comments/{comment.data['id']}/").status_code, 204)
        self.client.force_authenticate(self.fan)
        self.assertEqual(self.client.delete(f"/api/v1/moments/{moment.pk}/like/").data["like_count"], 0)

    def test_followers_only_moments_cannot_be_liked_or_commented_by_strangers(self):
        moment = self.make(visibility="followers")
        self.client.force_authenticate(self.stranger)
        self.assertEqual(self.client.post(f"/api/v1/moments/{moment.pk}/like/").status_code, 404)
        self.assertEqual(self.client.post(f"/api/v1/moments/{moment.pk}/comments/", {"body": "hi"}, format="json").status_code, 404)

    def test_story_tray_groups_followed_authors_and_tracks_views(self):
        story = self.make("story")
        self.make("post")
        own = Moment.objects.create(author=self.fan, kind="story", media=SimpleUploadedFile("o.jpg", b"\xff\xd8\xff\xe0 jpeg", content_type="image/jpeg"), expires_at=timezone.now() + timezone.timedelta(hours=1))
        self.client.force_authenticate(self.fan)
        self.assertEqual(self.client.get("/api/v1/moments/stories/").data["results"], [])
        self.Follow.objects.create(follower=self.fan, following=self.author, accepted=True)
        groups = self.client.get("/api/v1/moments/stories/").data["results"]
        self.assertEqual([g["author"]["handle"] for g in groups], ["author"])
        self.assertFalse(groups[0]["own"])
        self.assertTrue(groups[0]["has_unseen"])
        self.assertEqual(len(groups[0]["stories"]), 1)
        self.assertEqual(self.client.post(f"/api/v1/moments/{story.pk}/view/").status_code, 204)
        self.assertFalse(self.client.get("/api/v1/moments/stories/").data["results"][0]["has_unseen"])
        self.assertEqual(self.client.get(f"/api/v1/moments/{story.pk}/viewers/").status_code, 403)
        self.client.force_authenticate(self.author)
        self.assertEqual(self.client.get(f"/api/v1/moments/{story.pk}/").data["view_count"], 1)
        self.assertEqual([p["handle"] for p in self.client.get(f"/api/v1/moments/{story.pk}/viewers/").data["results"]], ["fan"])
        self.assertIsNotNone(own.pk)

    def test_following_scope_and_kind_filter(self):
        self.make("post", caption="from author")
        self.client.force_authenticate(self.fan)
        own = Moment.objects.create(author=self.fan, kind="post", caption="my own moment")
        self.assertEqual(self.client.get("/api/v1/moments/?kind=post&scope=recommended").data["count"], 1)
        self.assertEqual(self.client.get("/api/v1/moments/?kind=post&scope=following").data["count"], 0)
        self.Follow.objects.create(follower=self.fan, following=self.author, accepted=True)
        self.assertEqual(self.client.get("/api/v1/moments/?kind=post&scope=following").data["count"], 1)
        self.assertEqual(self.client.get("/api/v1/moments/?kind=story").data["count"], 0)
        self.assertTrue(Moment.objects.filter(pk=own.pk, author=self.fan).exists())

    def test_recommendation_controls_filter_moments_and_can_be_undone(self):
        from .models import RecommendationControl
        first = self.make(caption="A #photography moment")
        second = self.make(caption="A garden moment")
        self.client.force_authenticate(self.fan)
        response = self.client.post("/api/v1/recommendation-controls/", {"kind": "not_interested", "moment": first.pk}, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        ids = {item["id"] for item in self.client.get("/api/v1/moments/?kind=post&scope=recommended").data["results"]}
        self.assertNotIn(first.pk, ids)
        self.assertIn(second.pk, ids)
        self.client.post("/api/v1/recommendation-controls/", {"kind": "mute_topic", "topic": "photography"}, format="json")
        self.assertNotIn(first.pk, {item["id"] for item in self.client.get("/api/v1/moments/?kind=post&scope=recommended").data["results"]})
        self.client.delete(f"/api/v1/recommendation-controls/{response.data['id']}/")
        self.assertEqual(RecommendationControl.objects.filter(user=self.fan).count(), 1)


class StoryDesignTests(TestCase):
    def setUp(self):
        from django.contrib.auth import get_user_model
        from rest_framework.test import APIClient
        self.client = APIClient()
        self.user = get_user_model().objects.create_user(email="d@example.test", username="d", handle="designer", password="Strong-Unique-Password-987!")
        self.client.force_authenticate(self.user)

    def design(self, **extra):
        return {"background": {"kind": "gradient", "from": "#112233", "to": "#445566", "angle": 160}, "filter": "none", "duration": 6,
                "layers": [{"id": "t1", "type": "text", "x": 50, "y": 40, "size": 8, "rotation": -4, "text": "Hello", "color": "#ffffff", "font": "serif", "bg": "soft", "align": "center"},
                           {"id": "e1", "type": "emoji", "x": 30, "y": 70, "size": 16, "rotation": 0, "char": "🔥"},
                           {"id": "l1", "type": "link", "x": 50, "y": 85, "size": 5, "rotation": 0, "label": "My site", "url": "https://example.com", "color": "#ffffff"}], **extra}

    def test_text_only_story_with_designed_layers(self):
        response = self.client.post("/api/v1/moments/", {"kind": "story", "story": self.design()}, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        self.assertFalse(response.data["media"])
        self.assertEqual(response.data["story"]["layers"][0]["text"], "Hello")
        self.assertEqual(response.data["story"]["duration"], 6)

    def test_text_story_needs_background_and_a_layer_and_posts_need_media(self):
        self.assertEqual(self.client.post("/api/v1/moments/", {"kind": "story", "story": {"background": self.design()["background"], "layers": []}}, format="json").status_code, 400)
        self.assertEqual(self.client.post("/api/v1/moments/", {"kind": "story"}, format="json").status_code, 400)
        self.assertEqual(self.client.post("/api/v1/moments/", {"kind": "post", "story": self.design()}, format="json").status_code, 400)

    def test_story_design_is_validated(self):
        bad = [
            {"layers": [{"id": "x", "type": "link", "label": "x", "url": "javascript:alert(1)"}]},
            {"layers": [{"id": "x", "type": "text", "text": "hi", "color": "red"}]},
            {"layers": [{"id": "x", "type": "text", "text": "hi", "font": "comic"}]},
            {"layers": [{"id": "x", "type": "emoji", "char": "x", "x": 500}]},
            {"layers": [{"id": "x", "type": "text", "text": "hi", "onclick": "x"}]},
            {"layers": [{"id": "a", "type": "emoji", "char": "x"}, {"id": "a", "type": "emoji", "char": "y"}]},
            {"filter": "sepia-9000"}, {"duration": 99}, {"unknown": 1},
        ]
        for extra in bad:
            payload = {**self.design(), **extra}
            self.assertEqual(self.client.post("/api/v1/moments/", {"kind": "story", "story": payload}, format="json").status_code, 400, extra)

    def test_design_can_be_updated_and_survives_multipart_uploads(self):
        import json
        upload = SimpleUploadedFile("s.jpg", b"\xff\xd8\xff\xe0 jpeg", content_type="image/jpeg")
        created = self.client.post("/api/v1/moments/", {"kind": "story", "media": upload, "story": json.dumps({"filter": "warm", "layers": []})}, format="multipart")
        self.assertEqual(created.status_code, 201, created.data)
        self.assertEqual(created.data["story"]["filter"], "warm")
        updated = self.client.patch(f"/api/v1/moments/{created.data['id']}/", {"story": self.design()}, format="json")
        self.assertEqual(updated.status_code, 200, updated.data)
        self.assertEqual(len(updated.data["story"]["layers"]), 3)
