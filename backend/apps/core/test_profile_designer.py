from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from apps.core.models import StudioSite

User = get_user_model()


def layer(**extra):
    base = {"id": "l1", "type": "text", "x": 50, "y": 20, "w": 40, "rotation": 0, "text": "Hello"}
    base.update(extra)
    return base


def canvas(*layers, **extra):
    return {"height": 120, "background": "#112233", "layers": list(layers), **extra}


class ProfileDesignerTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="designer", email="d@example.com", handle="designer", password="correct-horse-battery-1")
        self.client = APIClient()
        self.client.force_authenticate(self.user)

    def patch(self, **payload):
        return self.client.patch("/api/v1/studio/site/", payload, format="json")

    # --- defaults and persistence -------------------------------------------------
    def test_new_sites_use_the_standard_page_builder(self):
        data = self.client.get("/api/v1/studio/site/").data
        self.assertEqual(data["mode"], "standard")
        self.assertEqual(data["canvas"], {})
        self.assertEqual(data["custom_html"], "")

    def test_canvas_mode_round_trips_and_is_public(self):
        spin = layer(id="spin", animation="spin", duration=4, css="& { filter: drop-shadow(0 0 6px gold); }\n@keyframes bob { from { top: 0 } to { top: 4px } }")
        response = self.patch(mode="canvas", visibility="public", canvas=canvas(layer(id="a", type="avatar", w=20), spin))
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.data["mode"], "canvas")
        self.assertEqual([item["id"] for item in response.data["canvas"]["layers"]], ["a", "spin"])
        public = APIClient().get("/api/v1/studio/sites/designer/")
        self.assertEqual(public.status_code, 200)
        self.assertEqual(public.data["mode"], "canvas")
        self.assertEqual(public.data["canvas"]["layers"][1]["animation"], "spin")

    def test_code_mode_stores_markup_and_css(self):
        response = self.patch(mode="code", custom_html="<h1>{{display_name}}</h1>", custom_css="h1 { color: hotpink; }")
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.data["custom_html"], "<h1>{{display_name}}</h1>")

    def test_switching_mode_keeps_the_other_designs(self):
        self.patch(mode="canvas", canvas=canvas(layer()), custom_html="<p>kept</p>")
        self.patch(mode="standard")
        site = StudioSite.objects.get(owner=self.user)
        self.assertEqual(site.mode, "standard")
        self.assertEqual(site.canvas["layers"][0]["text"], "Hello")
        self.assertEqual(site.custom_html, "<p>kept</p>")

    # --- validation -----------------------------------------------------------------
    def test_rejects_unknown_mode(self):
        self.assertEqual(self.patch(mode="chaos").status_code, 400)

    def test_rejects_malformed_canvas(self):
        bad = [
            "not an object",
            canvas(layer(type="script")),
            canvas(layer(unknown="x")),
            canvas(layer(id="has space")),
            canvas(layer(id="dup"), layer(id="dup")),
            canvas(layer(x="left")),
            canvas(layer(x=True)),
            canvas(layer(w=0)),
            canvas(layer(w=9999)),
            canvas(layer(rotation=1000)),
            canvas(layer(opacity=2)),
            canvas(layer(color="red")),
            canvas(layer(animation="explode")),
            canvas(layer(duration=0)),
            canvas(layer(font="comic-sans")),
            canvas(layer(text="x" * 3001)),
            canvas(*[layer(id=f"l{i}") for i in range(61)]),
            {**canvas(), "height": 5},
            {**canvas(), "background": "blue"},
            {**canvas(), "extra": 1},
        ]
        for payload in bad:
            self.assertEqual(self.patch(canvas=payload).status_code, 400, payload if not isinstance(payload, dict) else str(payload)[:160])

    def test_rejects_unsafe_urls(self):
        for url in ("javascript:alert(1)", "data:text/html,<script>", "//evil.test/x.png", "ftp://x.test/a"):
            self.assertEqual(self.patch(canvas=canvas(layer(type="image", url=url))).status_code, 400, url)
        self.assertEqual(self.patch(canvas=canvas(layer(type="button", url="javascript:alert(1)"))).status_code, 400)
        self.assertEqual(self.patch(canvas={**canvas(), "background_image": "http://x.test/a.png;evil"}).status_code, 400)

    def test_layer_css_goes_through_the_same_validator_as_page_css(self):
        for css in ("@import url(https://evil.test/x.css);", "& { background: url(javascript:alert(1)); }", "& { behavior: url(x) }", "a { color: red", "& { content: '</style><script>' }"):
            self.assertEqual(self.patch(canvas=canvas(layer(css=css))).status_code, 400, css)

    def test_raw_html_layers_are_bounded_not_trusted(self):
        # Markup is rendered in the sandboxed iframe; the server only bounds its size.
        self.assertEqual(self.patch(canvas=canvas(layer(type="html", text="<p>ok</p>"))).status_code, 200)
        self.assertEqual(self.patch(canvas=canvas(layer(type="html", text="x" * 30001))).status_code, 400)
        self.assertEqual(self.patch(custom_html="x" * 30001).status_code, 400)

    def test_every_profile_part_can_be_placed(self):
        parts = ["avatar", "cover", "name", "handle", "bio", "stats", "actions", "website", "about", "links", "writing", "posts", "moments"]
        free = ["text", "heading", "image", "button", "shape", "emoji", "html"]
        layers = [layer(id=f"p-{kind}", type=kind) for kind in parts + free]
        self.assertEqual(self.patch(canvas=canvas(*layers)).status_code, 200)

    def test_other_users_cannot_change_my_design(self):
        self.client.force_authenticate(None)
        self.assertIn(self.patch(mode="canvas").status_code, (401, 403))


class ProfileArticlePathTests(TestCase):
    def test_public_site_articles_carry_the_path_of_their_own_page(self):
        from apps.publishing.models import BlogArticle, BlogProfile
        owner = User.objects.create_user(username="writer", email="w@example.com", handle="writer", password="correct-horse-battery-1")
        StudioSite.objects.create(owner=owner, visibility=StudioSite.Visibility.PUBLIC)
        blog = BlogProfile.objects.create(owner=owner, title="Notes")
        BlogArticle.objects.create(author=owner, blog=blog, title="In a blog", body="x", status="published")
        BlogArticle.objects.create(author=owner, title="No blog", body="x", status="published")
        paths = {item["title"]: item["path"] for item in APIClient().get("/api/v1/studio/sites/writer/").data["articles"]}
        self.assertEqual(paths["In a blog"], "/blogs/@writer/notes/in-a-blog")
        self.assertIsNone(paths["No blog"])
