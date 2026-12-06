"""Validation for the visual design of a Story: background, filter, duration and overlay layers."""
import re

from rest_framework import serializers

_HEX = re.compile(r"^#[0-9a-fA-F]{6}$")
_HANDLE = re.compile(r"^[A-Za-z0-9_.-]{1,40}$")
FILTERS = {"none", "warm", "cool", "mono", "fade", "vivid", "noir"}
FONTS = {"sans", "serif", "mono", "display", "bold"}
LAYER_TYPES = {"text", "emoji", "link", "mention"}
MAX_LAYERS = 30


def _number(value, low, high, label):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not low <= value <= high:
        raise serializers.ValidationError(f"{label} must be between {low} and {high}.")
    return value


def _color(value, label="Colour"):
    if not isinstance(value, str) or not _HEX.match(value):
        raise serializers.ValidationError(f"{label} must look like #1a2b3c.")
    return value


def _text(value, limit, label):
    if not isinstance(value, str) or len(value) > limit:
        raise serializers.ValidationError(f"{label} must be {limit} characters or fewer.")
    return value


def _url(value):
    if not isinstance(value, str) or len(value) > 500 or not re.fullmatch(r"https?://[^\s\"'<>\\]+", value):
        raise serializers.ValidationError("Link stickers need a valid http or https address.")
    return value


def validate_story_design(value):
    if value in (None, ""):
        return {}
    if not isinstance(value, dict):
        raise serializers.ValidationError("Story design must be an object.")
    unknown = set(value) - {"background", "filter", "duration", "layers"}
    if unknown:
        raise serializers.ValidationError("Story design contains unsupported options.")
    cleaned = {}
    background = value.get("background")
    if background:
        if not isinstance(background, dict) or background.get("kind") not in {"solid", "gradient"}:
            raise serializers.ValidationError("Choose a solid or gradient background.")
        if background["kind"] == "solid":
            cleaned["background"] = {"kind": "solid", "color": _color(background.get("color"))}
        else:
            cleaned["background"] = {
                "kind": "gradient", "from": _color(background.get("from")), "to": _color(background.get("to")),
                "angle": _number(background.get("angle", 160), 0, 360, "Gradient angle"),
            }
    story_filter = value.get("filter", "none")
    if not isinstance(story_filter, str) or story_filter not in FILTERS:
        raise serializers.ValidationError("Choose a supported filter.")
    cleaned["filter"] = story_filter
    cleaned["duration"] = _number(value.get("duration", 5), 3, 15, "Duration")
    layers = value.get("layers", [])
    if not isinstance(layers, list) or len(layers) > MAX_LAYERS:
        raise serializers.ValidationError(f"A Story can have up to {MAX_LAYERS} layers.")
    seen, result = set(), []
    for layer in layers:
        if not isinstance(layer, dict):
            raise serializers.ValidationError("Each layer must be an object.")
        layer_id, kind = layer.get("id"), layer.get("type")
        if not isinstance(layer_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,48}", layer_id) or layer_id in seen:
            raise serializers.ValidationError("Every layer needs a unique, valid ID.")
        if kind not in LAYER_TYPES:
            raise serializers.ValidationError("Choose a supported layer type.")
        allowed = {"id", "type", "x", "y", "size", "rotation"} | {
            "text": {"text", "color", "font", "bg", "align"},
            "emoji": {"char"},
            "link": {"label", "url", "color"},
            "mention": {"handle"},
        }[kind]
        if set(layer) - allowed:
            raise serializers.ValidationError("A layer contains unsupported properties.")
        item = {
            "id": layer_id, "type": kind,
            "x": _number(layer.get("x", 50), 0, 100, "Position"), "y": _number(layer.get("y", 50), 0, 100, "Position"),
            "size": _number(layer.get("size", 7), 2, 60, "Size"), "rotation": _number(layer.get("rotation", 0), -180, 180, "Rotation"),
        }
        if kind == "text":
            font, bg, align = layer.get("font", "sans"), layer.get("bg", "none"), layer.get("align", "center")
            if font not in FONTS or bg not in {"none", "solid", "soft"} or align not in {"left", "center", "right"}:
                raise serializers.ValidationError("Choose a supported font, background and alignment.")
            item.update(text=_text(layer.get("text", ""), 280, "Text"), color=_color(layer.get("color", "#ffffff")), font=font, bg=bg, align=align)
        elif kind == "emoji":
            item["char"] = _text(layer.get("char", ""), 16, "Emoji")
            if not item["char"]:
                raise serializers.ValidationError("Choose an emoji.")
        elif kind == "link":
            item.update(label=_text(layer.get("label", ""), 40, "Link label"), url=_url(layer.get("url", "")), color=_color(layer.get("color", "#ffffff")))
        else:
            handle = layer.get("handle", "")
            if not isinstance(handle, str) or not _HANDLE.match(handle.lstrip("@")):
                raise serializers.ValidationError("Mentions need a valid handle.")
            item["handle"] = handle.lstrip("@")
        seen.add(layer_id)
        result.append(item)
    cleaned["layers"] = result
    return cleaned
