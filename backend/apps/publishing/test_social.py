from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.core.models import Notification
from apps.core.notifications import mentioned_handles
from apps.federation.models import Follow
from apps.moderation.models import UserRelation

from .models import ArticleComment, BlogArticle, BlogProfile, Post


def make_user(handle, **extra):
    return get_user_model().objects.create_user(
        username=handle, email=f"{handle}@example.test", handle=handle, password="a-long-test-password", **extra,
    )


class MentionParsingTests(TestCase):
    def test_extracts_distinct_handles_and_ignores_emails_and_paths(self):
        text = "hi @Ana and @bob, mail ana@example.com or see /@carol; again @ana"
        self.assertEqual(mentioned_handles(text), ["ana", "bob"])

    def test_caps_the_number_of_mentions(self):
        text = " ".join(f"@user{i}" for i in range(30))
        self.assertEqual(len(mentioned_handles(text)), 10)


class RepostTests(TestCase):
    def setUp(self):
        self.author = make_user("author")
        self.reader = make_user("reader")
        self.client = APIClient()
        self.client.force_authenticate(self.reader)

    def test_repost_toggles_and_notifies_the_author_once(self):
        post = Post.objects.create(author=self.author, body="Worth sharing")
        first = self.client.post(f"/api/v1/posts/{post.pk}/repost/")
        self.assertEqual(first.status_code, 200)
        self.assertEqual(first.data, {"id": post.pk, "reposted": True, "repost_count": 1})
        self.assertTrue(Notification.objects.filter(recipient=self.author, kind="repost").exists())
        detail = self.client.get(f"/api/v1/posts/{post.pk}/")
        self.assertTrue(detail.data["reposted"])
        self.assertEqual(detail.data["repost_count"], 1)
        second = self.client.post(f"/api/v1/posts/{post.pk}/repost/")
        self.assertFalse(second.data["reposted"])
        self.assertEqual(Post.objects.filter(repost_of=post).count(), 0)

    def test_reposting_a_plain_repost_shares_the_original(self):
        post = Post.objects.create(author=self.author, body="Original")
        middle = Post.objects.create(author=make_user("middle"), body="", repost_of=post)
        response = self.client.post(f"/api/v1/posts/{middle.pk}/repost/")
        self.assertEqual(response.data["id"], post.pk)
        self.assertTrue(Post.objects.filter(author=self.reader, repost_of=post, body="").exists())

    def test_followers_only_posts_cannot_be_reposted_or_quoted(self):
        Follow.objects.create(follower=self.reader, following=self.author, accepted=True)
        post = Post.objects.create(author=self.author, body="Just for followers", visibility=Post.Visibility.FOLLOWERS)
        self.assertEqual(self.client.post(f"/api/v1/posts/{post.pk}/repost/").status_code, 403)
        quote = self.client.post("/api/v1/posts/", {"body": "Look", "repost_of": post.pk}, format="json")
        self.assertEqual(quote.status_code, 403)

    def test_quote_post_nests_the_original_and_notifies_with_quote_kind(self):
        post = Post.objects.create(author=self.author, body="Original thought")
        response = self.client.post("/api/v1/posts/", {"body": "I disagree", "repost_of": post.pk}, format="json")
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.data["reposted_post"]["id"], post.pk)
        self.assertEqual(response.data["reposted_post"]["body"], "Original thought")
        self.assertIsNone(response.data["reposted_post"]["reposted_post"])
        self.assertTrue(Notification.objects.filter(recipient=self.author, kind="quote").exists())

    def test_empty_post_without_repost_is_rejected(self):
        response = self.client.post("/api/v1/posts/", {"body": "   "}, format="json")
        self.assertEqual(response.status_code, 400)

    def test_quote_of_a_post_that_went_private_shows_as_unavailable(self):
        post = Post.objects.create(author=self.author, body="Soon private")
        quote = Post.objects.create(author=self.reader, body="Quoting", repost_of=post)
        post.visibility = Post.Visibility.PRIVATE
        post.save()
        response = self.client.get(f"/api/v1/posts/{quote.pk}/")
        self.assertEqual(response.data["reposted_post"], {"id": post.pk, "unavailable": True})

    def test_feed_drops_plain_reposts_of_blocked_authors(self):
        post = Post.objects.create(author=self.author, body="Blocked author's post")
        sharer = make_user("sharer")
        Post.objects.create(author=sharer, body="", repost_of=post)
        UserRelation.objects.create(owner=self.reader, target=self.author, kind=UserRelation.Kind.BLOCK)
        response = self.client.get("/api/v1/posts/feed/")
        bodies = [(item["author"]["handle"], item["repost_of"]) for item in response.data["results"]]
        self.assertNotIn(("sharer", post.pk), bodies)


class MentionNotificationTests(TestCase):
    def setUp(self):
        self.author = make_user("author")
        self.friend = make_user("friend")
        self.stranger = make_user("stranger")
        self.client = APIClient()
        self.client.force_authenticate(self.author)

    def test_public_post_mentions_notify_each_user_once(self):
        self.client.post("/api/v1/posts/", {"body": "Hey @friend and @stranger and @friend and @nobody"}, format="json")
        self.assertEqual(Notification.objects.filter(kind="mention", recipient=self.friend).count(), 1)
        self.assertEqual(Notification.objects.filter(kind="mention", recipient=self.stranger).count(), 1)

    def test_followers_only_mentions_reach_only_followers(self):
        Follow.objects.create(follower=self.friend, following=self.author, accepted=True)
        self.client.post("/api/v1/posts/", {"body": "@friend @stranger secret", "visibility": "followers"}, format="json")
        self.assertTrue(Notification.objects.filter(kind="mention", recipient=self.friend).exists())
        self.assertFalse(Notification.objects.filter(kind="mention", recipient=self.stranger).exists())

    def test_mentions_skip_users_who_blocked_the_author(self):
        UserRelation.objects.create(owner=self.friend, target=self.author, kind=UserRelation.Kind.BLOCK)
        self.client.post("/api/v1/posts/", {"body": "hi @friend"}, format="json")
        self.assertFalse(Notification.objects.filter(kind="mention", recipient=self.friend).exists())

    def test_reply_author_gets_reply_not_also_mention(self):
        parent = Post.objects.create(author=self.friend, body="Question?")
        self.client.post("/api/v1/posts/", {"body": "@friend answer", "reply_to": parent.pk}, format="json")
        kinds = list(Notification.objects.filter(recipient=self.friend).values_list("kind", flat=True))
        self.assertEqual(kinds, ["post_reply"])


class ArticleCommentTests(TestCase):
    def setUp(self):
        self.author = make_user("writer")
        self.reader = make_user("reader")
        self.blog = BlogProfile.objects.create(owner=self.author, title="Notes", slug="notes")
        self.article = BlogArticle.objects.create(author=self.author, blog=self.blog, title="Hello", body="Body", status=BlogArticle.Status.PUBLISHED, published_at=timezone.now())
        self.client = APIClient()

    def url(self, suffix=""):
        return f"/api/v1/blogs/{self.article.slug}/comments/{suffix}"

    def test_reader_comments_and_author_is_notified(self):
        self.client.force_authenticate(self.reader)
        response = self.client.post(self.url(), {"body": "Lovely piece"}, format="json")
        self.assertEqual(response.status_code, 201)
        self.assertTrue(response.data["can_delete"])
        note = Notification.objects.get(recipient=self.author, kind="article_comment")
        # Slugs are unique per author, so the target names both.
        self.assertEqual((note.target_type, note.target_id), ("article", f"{self.author.pk}/{self.article.slug}"))
        listing = APIClient().get(self.url())
        self.assertEqual([item["body"] for item in listing.data["results"]], ["Lovely piece"])
        self.assertEqual(APIClient().get(f"/api/v1/blogs/{self.article.slug}/").data["comment_count"], 1)

    def test_reply_notifies_parent_commenter(self):
        parent = ArticleComment.objects.create(article=self.article, author=self.reader, body="First")
        self.client.force_authenticate(self.author)
        response = self.client.post(self.url(), {"body": "Thanks", "parent": parent.pk}, format="json")
        self.assertEqual(response.status_code, 201)
        self.assertTrue(Notification.objects.filter(recipient=self.reader, kind="comment_reply").exists())

    def test_parent_from_another_article_is_rejected(self):
        other = BlogArticle.objects.create(author=self.author, blog=self.blog, title="Other", body="b", status=BlogArticle.Status.PUBLISHED, published_at=timezone.now())
        stray = ArticleComment.objects.create(article=other, author=self.reader, body="Elsewhere")
        self.client.force_authenticate(self.reader)
        response = self.client.post(self.url(), {"body": "x", "parent": stray.pk}, format="json")
        self.assertEqual(response.status_code, 400)

    def test_comments_can_be_turned_off(self):
        self.article.comments_enabled = False
        self.article.save()
        self.client.force_authenticate(self.reader)
        self.assertEqual(self.client.post(self.url(), {"body": "Hi"}, format="json").status_code, 403)

    def test_draft_articles_have_no_comments(self):
        self.article.status = BlogArticle.Status.DRAFT
        self.article.save()
        self.client.force_authenticate(self.author)
        self.assertEqual(self.client.get(self.url()).status_code, 404)

    def test_article_author_can_remove_any_comment_but_others_cannot(self):
        comment = ArticleComment.objects.create(article=self.article, author=self.reader, body="Hmm")
        bystander = make_user("bystander")
        self.client.force_authenticate(bystander)
        self.assertEqual(self.client.delete(self.url(f"{comment.pk}/")).status_code, 403)
        self.client.force_authenticate(self.author)
        self.assertEqual(self.client.delete(self.url(f"{comment.pk}/")).status_code, 204)
        self.assertFalse(ArticleComment.objects.filter(pk=comment.pk).exists())

    def test_comments_by_blocked_users_are_hidden(self):
        ArticleComment.objects.create(article=self.article, author=self.reader, body="From reader")
        viewer = make_user("viewer")
        UserRelation.objects.create(owner=viewer, target=self.reader, kind=UserRelation.Kind.BLOCK)
        self.client.force_authenticate(viewer)
        self.assertEqual(self.client.get(self.url()).data["results"], [])


class BlogFeedTests(TestCase):
    def setUp(self):
        self.author = make_user("writer", display_name="Writer")
        self.blog = BlogProfile.objects.create(owner=self.author, title="Field Notes", slug="field-notes", description="Short essays")

    def test_feed_lists_only_published_articles(self):
        BlogArticle.objects.create(author=self.author, blog=self.blog, title="Out now", body="b", excerpt="An excerpt", status=BlogArticle.Status.PUBLISHED, published_at=timezone.now())
        BlogArticle.objects.create(author=self.author, blog=self.blog, title="Secret draft", body="b")
        response = self.client.get("/api/v1/blogs/by-handle/writer/field-notes/rss.xml")
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response["Content-Type"].startswith("application/rss+xml"))
        body = response.content.decode()
        self.assertIn("<title>Field Notes</title>", body)
        self.assertIn("Out now", body)
        self.assertIn("/blogs/writer/field-notes/out-now", body)
        self.assertNotIn("Secret draft", body)

    def test_default_feed_and_undiscoverable_owner(self):
        self.assertEqual(self.client.get("/api/v1/blogs/by-handle/writer/rss.xml").status_code, 200)
        self.author.is_discoverable = False
        self.author.save()
        self.assertEqual(self.client.get("/api/v1/blogs/by-handle/writer/rss.xml").status_code, 404)
