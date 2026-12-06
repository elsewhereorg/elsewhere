"""Validation for user-authored styling: custom CSS, custom HTML and profile design settings.

Threat model
------------
* Custom CSS is rendered inside the public page, scoped to the author's page root and
  contained (the client wraps it in a ``contain: paint`` frame so ``position: fixed``
  overlays cannot escape). The server therefore blocks anything that can run script,
  pull in remote stylesheets/fonts, or hide a payload behind escapes or comments.
* Custom HTML is never injected into the app's DOM. The client renders it inside a
  sandboxed iframe (no same-origin, no author scripts, CSP-locked), so the server only
  bounds its size. API consumers outside this client must treat it as untrusted markup.
"""
import re

from rest_framework import serializers

MAX_CSS = 30000
MAX_HTML = 30000

_ALLOWED_AT_RULES = {"media", "supports", "keyframes", "-webkit-keyframes"}
_BLOCKED_TOKENS = (
    "expression(", "javascript:", "vbscript:", "behavior:", "-moz-binding", "-o-link", "</", "<!--", "-->",
)
_BLOCKED_FUNCTIONS = re.compile(r"(?<![\w-])(image-set|-webkit-image-set|cross-fade|image|element|paint|src)\s*\(", re.I)
_URL_FUNCTION = re.compile(r"url\(\s*([^)]*)\)", re.I)
_SAFE_URL = re.compile(r"""^(["']?)(https://[^\s"'()<>\\]{1,500}|data:image/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]{1,200000})\1$""")
_COMMENT = re.compile(r"/\*.*?\*/", re.S)


def validate_custom_css(value):
    """Return comment-stripped CSS, or raise ``ValidationError``."""
    if value is None:
        return ""
    if not isinstance(value, str) or len(value) > MAX_CSS:
        raise serializers.ValidationError(f"Custom CSS must be {MAX_CSS:,} characters or fewer.")
    css = _COMMENT.sub("", value).replace("\x00", "").strip()
    if "/*" in css:
        raise serializers.ValidationError("Close every CSS comment.")
    if not css:
        return ""
    if "\\" in css:
        raise serializers.ValidationError("Custom CSS cannot contain backslash escapes.")
    lowered = css.lower()
    if any(token in lowered for token in _BLOCKED_TOKENS):
        raise serializers.ValidationError("Custom CSS cannot contain scripts, HTML or legacy executable values.")
    if _BLOCKED_FUNCTIONS.search(css):
        raise serializers.ValidationError("Use url() for images; image-set(), element() and similar functions are not supported.")
    for at_rule in re.findall(r"@([\w-]+)", css):
        if at_rule.lower() not in _ALLOWED_AT_RULES:
            raise serializers.ValidationError(f"@{at_rule} is not supported. You can use @media, @supports and @keyframes.")
    for argument in _URL_FUNCTION.findall(css):
        if not _SAFE_URL.match(argument.strip()):
            raise serializers.ValidationError("url() must point to an https:// address or an embedded PNG, JPEG, GIF or WebP image.")
    depth = 0
    for char in css:
        if char == "{":
            depth += 1
            if depth > 3:
                raise serializers.ValidationError("CSS blocks are nested too deeply.")
        elif char == "}":
            depth -= 1
            if depth < 0:
                raise serializers.ValidationError("CSS has an unmatched closing brace.")
    if depth != 0:
        raise serializers.ValidationError("CSS has an unclosed brace.")
    return css


def validate_custom_html(value):
    if value is None:
        return ""
    if not isinstance(value, str) or len(value) > MAX_HTML:
        raise serializers.ValidationError(f"Custom HTML must be {MAX_HTML:,} characters or fewer.")
    return value.replace("\x00", "")


# ---------------------------------------------------------------- profile design
FONTS = {"sans", "serif", "mono", "rounded", "display"}
DESIGN_CHOICES = {
    "font": FONTS,
    "heading_font": FONTS,
    "layout": {"sidebar-left", "sidebar-right", "stacked", "centered"},
    "width": {"narrow", "normal", "wide", "full"},
    "density": {"compact", "comfortable", "airy"},
    "radius": {"sharp", "soft", "round"},
    "avatar": {"circle", "rounded", "square"},
    "cover_height": {"short", "medium", "tall"},
    "link_style": {"underline", "plain", "pill"},
    "section_style": {"plain", "cards", "outlined"},
    "heading_size": {"small", "medium", "large"},
    "text_align": {"left", "center"},
    "background_fit": {"cover", "tile", "fixed"},
}
DESIGN_COLORS = {"background", "text", "tone", "surface"}
DESIGN_URLS = {"background_image"}
_HEX = re.compile(r"^#[0-9a-fA-F]{6}$")


def validate_design(value):
    if value in (None, ""):
        return {}
    if not isinstance(value, dict):
        raise serializers.ValidationError("Design settings must be an object.")
    unknown = set(value) - set(DESIGN_CHOICES) - DESIGN_COLORS - DESIGN_URLS
    if unknown:
        raise serializers.ValidationError("Design settings contain unsupported options.")
    cleaned = {}
    for key, item in value.items():
        if item in ("", None):
            continue
        if key in DESIGN_CHOICES:
            if not isinstance(item, str) or item not in DESIGN_CHOICES[key]:
                raise serializers.ValidationError(f"Choose a supported value for {key.replace('_', ' ')}.")
        elif key in DESIGN_COLORS:
            if not isinstance(item, str) or not _HEX.match(item):
                raise serializers.ValidationError("Colours must look like #1a2b3c.")
        else:
            if not isinstance(item, str) or not re.fullmatch(r"https://[^\s\"'()<>\\]{1,500}", item):
                raise serializers.ValidationError("Background images must use an https:// address.")
        cleaned[key] = item
    return cleaned


# ---------------------------------------------------------------- profile canvas
CANVAS_PARTS = {"avatar", "cover", "name", "handle", "bio", "stats", "actions", "website", "about", "links", "writing", "posts", "moments"}
CANVAS_FREE = {"text", "heading", "image", "button", "shape", "emoji", "html"}
CANVAS_ANIMATIONS = {"none", "float", "spin", "pulse", "wiggle", "bounce", "fade", "slide", "glow", "swing", "shake"}
CANVAS_ALIGN = {"left", "center", "right"}
_CANVAS_NUMBERS = {
    "x": (-50, 150), "y": (-50, 800), "w": (1, 200), "h": (1, 400), "rotation": (-360, 360), "opacity": (0, 1),
    "size": (0.5, 40), "radius": (0, 100), "border_width": (0, 5), "duration": (0.2, 30), "delay": (0, 30),
}
_CANVAS_COLORS = {"color", "bg", "border_color"}
_CANVAS_BOOLS = {"hidden", "shadow"}
_CANVAS_STRINGS = {"id", "type", "text", "url", "alt", "css", "font", "align", "animation"}
_CANVAS_LAYER_KEYS = set(_CANVAS_NUMBERS) | _CANVAS_COLORS | _CANVAS_BOOLS | _CANVAS_STRINGS
MAX_CANVAS_LAYERS = 60
MAX_CANVAS_TEXT = 3000
MAX_CANVAS_TOTAL = 150000
_LAYER_ID = re.compile(r"^[A-Za-z0-9_-]{1,48}$")
_HTTP_URL = re.compile(r"^https?://[^\s\"'()<>\\]{1,990}$")


def _number(value, low, high, label):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or value != value or value in (float("inf"), float("-inf")):
        raise serializers.ValidationError(f"{label} must be a number.")
    if not low <= value <= high:
        raise serializers.ValidationError(f"{label} must be between {low} and {high}.")
    return value


def _validate_layer(item, seen):
    if not isinstance(item, dict):
        raise serializers.ValidationError("Every canvas element must be an object.")
    unknown = set(item) - _CANVAS_LAYER_KEYS
    if unknown:
        raise serializers.ValidationError("A canvas element contains unsupported properties.")
    layer_id, kind = item.get("id"), item.get("type")
    if not isinstance(layer_id, str) or not _LAYER_ID.match(layer_id) or layer_id in seen:
        raise serializers.ValidationError("Every canvas element needs a unique, valid ID.")
    if not isinstance(kind, str) or kind not in CANVAS_PARTS | CANVAS_FREE:
        raise serializers.ValidationError("Choose a supported canvas element.")
    seen.add(layer_id)
    cleaned = {"id": layer_id, "type": kind}
    for key, (low, high) in _CANVAS_NUMBERS.items():
        if key in item and item[key] is not None:
            cleaned[key] = _number(item[key], low, high, key.replace("_", " ").capitalize())
    for key in ("x", "y", "w"):
        if key not in cleaned:
            raise serializers.ValidationError("Every canvas element needs a position and width.")
    for key in _CANVAS_COLORS:
        if item.get(key) not in (None, ""):
            if not isinstance(item[key], str) or not _HEX.match(item[key]):
                raise serializers.ValidationError("Colours must look like #1a2b3c.")
            cleaned[key] = item[key]
    for key in _CANVAS_BOOLS:
        if key in item:
            if not isinstance(item[key], bool):
                raise serializers.ValidationError(f"{key.capitalize()} must be true or false.")
            cleaned[key] = item[key]
    if item.get("font") not in (None, ""):
        if item["font"] not in FONTS:
            raise serializers.ValidationError("Choose a supported font.")
        cleaned["font"] = item["font"]
    if item.get("align") not in (None, ""):
        if item["align"] not in CANVAS_ALIGN:
            raise serializers.ValidationError("Choose a supported text alignment.")
        cleaned["align"] = item["align"]
    if item.get("animation") not in (None, ""):
        if item["animation"] not in CANVAS_ANIMATIONS:
            raise serializers.ValidationError("Choose a supported animation.")
        cleaned["animation"] = item["animation"]
    text = item.get("text", "")
    if not isinstance(text, str) or len(text) > (MAX_HTML if kind == "html" else MAX_CANVAS_TEXT):
        raise serializers.ValidationError("Element text is too long.")
    if text:
        cleaned["text"] = text.replace("\x00", "")
    for key, limit in (("url", 1000), ("alt", 250)):
        value = item.get(key, "")
        if not isinstance(value, str) or len(value) > limit:
            raise serializers.ValidationError(f"Element {key} is too long.")
        if key == "url" and value and not _HTTP_URL.match(value):
            raise serializers.ValidationError("Images and buttons need a valid http or https URL.")
        if value:
            cleaned[key] = value
    css = validate_custom_css(item.get("css", ""))
    if css:
        cleaned["css"] = css
    return cleaned


def validate_canvas(value):
    """Validate the free-form profile canvas. Returns a cleaned dict; unknown keys are rejected, never kept."""
    if value in (None, ""):
        return {}
    if not isinstance(value, dict):
        raise serializers.ValidationError("The canvas must be an object.")
    if not value:
        return {}
    unknown = set(value) - {"height", "background", "background_image", "background_fit", "layers"}
    if unknown:
        raise serializers.ValidationError("The canvas contains unsupported options.")
    cleaned = {"height": _number(value.get("height", 120), 20, 800, "Canvas height")}
    if value.get("background") not in (None, ""):
        if not isinstance(value["background"], str) or not _HEX.match(value["background"]):
            raise serializers.ValidationError("Colours must look like #1a2b3c.")
        cleaned["background"] = value["background"]
    if value.get("background_image") not in (None, ""):
        if not isinstance(value["background_image"], str) or not re.fullmatch(r"https://[^\s\"'()<>\\]{1,500}", value["background_image"]):
            raise serializers.ValidationError("Background images must use an https:// address.")
        cleaned["background_image"] = value["background_image"]
    if value.get("background_fit") not in (None, ""):
        if value["background_fit"] not in {"cover", "tile", "fixed"}:
            raise serializers.ValidationError("Choose a supported background fit.")
        cleaned["background_fit"] = value["background_fit"]
    layers = value.get("layers", [])
    if not isinstance(layers, list) or len(layers) > MAX_CANVAS_LAYERS:
        raise serializers.ValidationError(f"A canvas can hold up to {MAX_CANVAS_LAYERS} elements.")
    seen = set()
    cleaned["layers"] = [_validate_layer(item, seen) for item in layers]
    if sum(len(layer.get("text", "")) + len(layer.get("css", "")) for layer in cleaned["layers"]) > MAX_CANVAS_TOTAL:
        raise serializers.ValidationError("This canvas holds too much text and CSS. Remove some before saving.")
    return cleaned

