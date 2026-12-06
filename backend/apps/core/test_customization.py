from django.test import SimpleTestCase, TestCase
from rest_framework import serializers
from rest_framework.test import APIClient

from apps.accounts.models import User
from apps.core.customization import validate_custom_css, validate_custom_html, validate_design


class CustomCssTests(SimpleTestCase):
    def rejects(self, css):
        with self.assertRaises(serializers.ValidationError, msg=css):
            validate_custom_css(css)

    def test_accepts_realistic_stylesheets(self):
        css = ".pf-name { font-size: 3rem; } @media (max-width: 600px) { .pf-rail { padding: 0; } } @keyframes spin { from { opacity: 0; } to { opacity: 1; } } .x { background: url(https://example.com/a.png) }"
        self.assertEqual(validate_custom_css(css), css)

    def test_strips_comments_so_they_cannot_hide_payloads(self):
        self.assertEqual(validate_custom_css("/* hi */ .a { color: red; }"), ".a { color: red; }")
        self.rejects(".a { background: ur/**/l(http://x) } /* open")
        self.rejects(".a { background: url(javas/**/cript:alert(1)) }")

    def test_rejects_remote_loading_and_executable_values(self):
        for css in (
            "@import url(https://evil.test/x.css);",
            "@font-face { font-family: x; src: url(https://evil.test/f.woff); }",
            ".a { background: url(http://evil.test/x.png); }",
            ".a { background: url(javascript:alert(1)); }",
            ".a { background: image-set('https://evil.test/x.png' 1x); }",
            ".a { width: expression(alert(1)); }",
            ".a { -moz-binding: url(x); }",
            ".a { content: '\\75 rl'; }",
            "</style><script>alert(1)</script>",
            ".a { color: red;",
            ".a { color: red; } }",
        ):
            self.rejects(css)

    def test_rejects_non_strings_and_oversized_values(self):
        self.rejects(["a"])
        self.rejects("a{color:red}" * 3000)


class CustomHtmlAndDesignTests(SimpleTestCase):
    def test_html_is_bounded_but_not_rewritten(self):
        self.assertEqual(validate_custom_html("<marquee>hi</marquee>"), "<marquee>hi</marquee>")
        with self.assertRaises(serializers.ValidationError):
            validate_custom_html("a" * 30001)

    def test_design_accepts_known_options_and_drops_blanks(self):
        cleaned = validate_design({"font": "serif", "layout": "stacked", "background": "#112233", "background_image": "https://example.com/bg.png", "radius": ""})
        self.assertEqual(cleaned, {"font": "serif", "layout": "stacked", "background": "#112233", "background_image": "https://example.com/bg.png"})

    def test_design_rejects_unknown_keys_values_colours_and_urls(self):
        for bad in ({"nope": "x"}, {"font": "comic"}, {"background": "red"}, {"tone": "#12"}, {"background_image": "http://example.com/a.png"}, {"background_image": "javascript:alert(1)"}, "text"):
            with self.assertRaises(serializers.ValidationError, msg=bad):
                validate_design(bad)


class CustomizationApiTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(email="maker@example.test", username="maker", handle="maker", password="Strong-Unique-Password-987!")
        self.client = APIClient()
        self.client.force_authenticate(self.user)

    def test_profile_site_stores_design_css_and_html_elements(self):
        payload = {
            "design": {"font": "mono", "layout": "sidebar-right", "tone": "#aa3355"},
            "custom_css": "@media (max-width: 700px) { .pf-name { font-size: 20px; } }",
            "elements": [{"id": "embed", "type": "html", "content": "<div style='color:red'>Hello</div>" * 400, "align": "left", "size": "medium"}],
        }
        response = self.client.patch("/api/v1/studio/site/", payload, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["design"]["layout"], "sidebar-right")
        self.assertEqual(response.data["elements"][0]["type"], "html")
        bad = self.client.patch("/api/v1/studio/site/", {"design": {"layout": "diagonal"}}, format="json")
        self.assertEqual(bad.status_code, 400)

    def test_pages_articles_and_blogs_accept_custom_code_and_reject_unsafe_css(self):
        page = self.client.post("/api/v1/studio/pages/", {"title": "Styled", "content": [{"id": "h1", "type": "html", "text": "<b>hi</b>"}], "custom_css": ".studio-public-block { color: #333; }", "custom_html": "<p>footer</p>"}, format="json")
        self.assertEqual(page.status_code, 201, page.data)
        self.assertEqual(page.data["custom_html"], "<p>footer</p>")
        unsafe = self.client.post("/api/v1/studio/pages/", {"title": "Bad", "custom_css": "@import 'x.css';"}, format="json")
        self.assertEqual(unsafe.status_code, 400)
        blog = self.client.post("/api/v1/studio/blogs/", {"title": "Notes", "accent": "graphite", "custom_css": ".public-blog-article { padding: 8px; }", "custom_html": "<hr>"}, format="json")
        self.assertIn(blog.status_code, (201, 200), getattr(blog, "data", None))
        article = self.client.post("/api/v1/blogs/", {"blog": blog.data["id"], "title": "Hi", "body": "Body", "custom_css": ".a { color: red; }", "custom_html": "<i>x</i>"}, format="json")
        self.assertEqual(article.status_code, 201, article.data)
        self.assertEqual(article.data["custom_html"], "<i>x</i>")
        bad_article = self.client.post("/api/v1/blogs/", {"title": "Hi2", "body": "Body", "custom_css": ".a { background: url(http://x/y) }"}, format="json")
        self.assertEqual(bad_article.status_code, 400)


class BlogDirectoryTests(TestCase):
    def test_lists_blogs_with_published_articles_only(self):
        from apps.publishing.models import BlogArticle, BlogProfile
        from django.utils import timezone
        owner = User.objects.create_user(email="w@example.test", username="writer", handle="writer", password="Strong-Unique-Password-987!")
        shown = BlogProfile.objects.create(owner=owner, title="Shown")
        BlogProfile.objects.create(owner=owner, title="Empty")
        draft_only = BlogProfile.objects.create(owner=owner, title="Drafts")
        BlogArticle.objects.create(author=owner, blog=shown, title="Live", body="x", status="published", published_at=timezone.now())
        BlogArticle.objects.create(author=owner, blog=draft_only, title="Hidden", body="x", status="draft")
        hidden_owner = User.objects.create_user(email="h@example.test", username="hid", handle="hid", password="Strong-Unique-Password-987!", is_discoverable=False)
        private = BlogProfile.objects.create(owner=hidden_owner, title="Private blog")
        BlogArticle.objects.create(author=hidden_owner, blog=private, title="P", body="x", status="published", published_at=timezone.now())
        response = APIClient().get("/api/v1/blogs/directory/")
        self.assertEqual(response.status_code, 200)
        titles = [blog["title"] for blog in response.data["results"]]
        self.assertEqual(titles, ["Shown"])
        self.assertEqual(response.data["results"][0]["article_count"], 1)
        self.assertEqual(APIClient().get("/api/v1/blogs/directory/?q=nomatch").data["results"], [])
