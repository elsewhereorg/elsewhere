import hashlib
import json
import re
import uuid
from datetime import datetime, timezone as dt_timezone
from urllib.parse import urlparse, urldefrag

from django.conf import settings
from django.contrib.auth import get_user_model
from django.db.models import Q
from django.http import HttpResponse
from django.utils import timezone
from django.views.decorators.csrf import csrf_exempt
from django.utils.decorators import method_decorator
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework import serializers
from rest_framework import permissions, viewsets
from rest_framework.parsers import JSONParser
from rest_framework.decorators import action
from django.shortcuts import get_object_or_404
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from .models import Follow, Activity, RemoteInstance, RemoteFollow
from .serializers import FollowSerializer

class NodeInfoSerializer(serializers.Serializer):
    version = serializers.CharField()
    software = serializers.DictField()
    protocols = serializers.ListField(child=serializers.CharField())
    usage = serializers.DictField()
    openRegistrations = serializers.BooleanField()
    services = serializers.DictField(required=False)
    metadata = serializers.DictField()


class ActivityJSONParser(JSONParser):
    media_type = "application/activity+json"


class ActivityLDJSONParser(JSONParser):
    media_type = "application/ld+json"

class NodeInfoView(APIView):
    serializer_class = NodeInfoSerializer
    authentication_classes = []
    permission_classes = [AllowAny]
    def get(self, request):
        protocols = ["activitypub"] if settings.ACTIVITYPUB_PUBLIC_KEY else []
        return Response({"version": "2.0", "software": {"name": "elsewhere", "version": "0.1.0"}, "protocols": protocols, "usage": {"users": {"total": get_user_model().objects.filter(is_active=True).count()}}, "openRegistrations": True, "services": {"inbound": [], "outbound": []}, "metadata": {"nodeName": settings.INSTANCE_NAME}})


class NodeInfoDiscoveryView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        href = f"https://{settings.INSTANCE_DOMAIN}/federation/nodeinfo/2.0/"
        return Response({"links": [{"rel": "http://nodeinfo.diaspora.software/ns/schema/2.0", "href": href}]})


class WebFingerView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        resource = request.query_params.get("resource", "")
        match = re.fullmatch(r"acct:([a-zA-Z0-9_-]{1,30})@" + re.escape(settings.INSTANCE_DOMAIN), resource)
        if not match:
            return Response({"detail": "Unknown resource."}, status=404)
        user = get_user_model().objects.filter(handle=match.group(1), is_active=True, is_discoverable=True).first()
        if not user:
            return Response({"detail": "Unknown resource."}, status=404)
        actor = f"https://{settings.INSTANCE_DOMAIN}/federation/users/{user.handle}/"
        return Response({"subject": resource, "links": [{"rel": "self", "type": "application/activity+json", "href": actor}]}, content_type="application/jrd+json")


class ActorView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request, handle):
        user = get_user_model().objects.filter(handle=handle, is_active=True, is_discoverable=True).first()
        if not user:
            return Response(status=404)
        actor = f"https://{settings.INSTANCE_DOMAIN}/federation/users/{user.handle}/"
        document = {"@context": "https://www.w3.org/ns/activitystreams", "id": actor, "type": "Person", "preferredUsername": user.handle, "name": user.display_name or user.handle, "inbox": actor + "inbox/", "outbox": actor + "outbox/", "url": f"https://{settings.INSTANCE_DOMAIN}/@{user.handle}"}
        if settings.ACTIVITYPUB_PUBLIC_KEY:
            document["publicKey"] = {"id": actor + "#main-key", "owner": actor, "publicKeyPem": settings.ACTIVITYPUB_PUBLIC_KEY.replace("\\n", "\n")}
        return Response(document, content_type="application/activity+json")


class OutboxView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request, handle):
        if not get_user_model().objects.filter(handle=handle, is_active=True, is_discoverable=True).exists():
            return Response(status=404)
        actor_uri = f"https://{settings.INSTANCE_DOMAIN}/federation/users/{handle}/"
        # Follow/Undo reveal the social graph (including private accounts), so they are never public.
        queryset = Activity.objects.filter(actor_uri=actor_uri, direction="out").exclude(activity_type__in=["Follow", "Undo"]).order_by("-received_at", "-pk")
        total_items = queryset.count()
        try:
            offset = int(request.query_params.get("cursor", "0"))
        except (TypeError, ValueError):
            return Response({"detail": "The outbox cursor must be a non-negative integer."}, status=400)
        if offset < 0 or offset > total_items:
            return Response({"detail": "The outbox cursor is outside the collection."}, status=400)
        base_url = f"https://{settings.INSTANCE_DOMAIN}{request.path}"
        if request.query_params.get("page", "false").lower() == "true":
            items = [item.payload for item in queryset[offset:offset + 20]]
            page = {"@context": "https://www.w3.org/ns/activitystreams", "id": f"{base_url}?page=true&cursor={offset}", "type": "OrderedCollectionPage", "partOf": base_url, "orderedItems": items}
            if offset + 20 < total_items:
                page["next"] = f"{base_url}?page=true&cursor={offset + 20}"
            if offset:
                page["prev"] = f"{base_url}?page=true&cursor={max(0, offset - 20)}"
            return Response(page, content_type="application/activity+json")
        return Response({"@context": "https://www.w3.org/ns/activitystreams", "id": base_url, "type": "OrderedCollection", "totalItems": total_items, "first": f"{base_url}?page=true&cursor=0" if total_items else None}, content_type="application/activity+json")


def _verify_http_signature(request, remote):
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding
    signature_header = request.headers.get("Signature", "")
    fields = dict(re.findall(r'(\w+)="([^"]*)"', signature_header))
    required = {"keyId", "headers", "signature", "algorithm"}
    if not required.issubset(fields):
        return False
    if fields["algorithm"].lower() != "rsa-sha256":
        return False
    signed_headers = fields["headers"].lower().split()
    if not {"(request-target)", "host", "date", "digest"}.issubset(signed_headers):
        return False
    key_uri = urlparse(fields["keyId"])
    key_domain = key_uri.hostname
    if key_uri.scheme != "https" or key_uri.username or key_uri.password:
        return False
    if not key_domain or key_domain.lower() != remote.domain.lower():
        return False
    # A domain-level key cache must never let one actor impersonate another
    # actor on the same host. The key must be published by the signed actor.
    if urldefrag(fields["keyId"])[0].rstrip("/") != request.data.get("actor", "").rstrip("/"):
        return False
    date_header = request.headers.get("Date", "")
    try:
        signed_at = datetime.strptime(date_header, "%a, %d %b %Y %H:%M:%S GMT").replace(tzinfo=dt_timezone.utc)
    except ValueError:
        return False
    if abs((timezone.now() - signed_at).total_seconds()) > 300:
        return False
    digest = "SHA-256=" + __import__("base64").b64encode(hashlib.sha256(request.body).digest()).decode()
    if request.headers.get("Digest") != digest:
        return False
    headers = fields["headers"].split()
    canonical = []
    for header in headers:
        if header == "(request-target)":
            canonical.append(f"(request-target): {request.method.lower()} {request.get_full_path()}")
        else:
            value = request.headers.get(header)
            if value is None:
                return False
            canonical.append(f"{header.lower()}: {value.strip()}")
    try:
        public_key = serialization.load_pem_public_key(remote.public_key.encode())
        public_key.verify(__import__("base64").b64decode(fields["signature"]), "\n".join(canonical).encode(), padding.PKCS1v15(), hashes.SHA256())
        return True
    except Exception:
        return False


@method_decorator(csrf_exempt, name="dispatch")
class InboxView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]
    parser_classes = [JSONParser, ActivityJSONParser, ActivityLDJSONParser]
    @extend_schema(request=OpenApiTypes.OBJECT, responses={200: None, 202: None, 400: OpenApiTypes.OBJECT, 401: OpenApiTypes.OBJECT, 413: OpenApiTypes.OBJECT, 501: OpenApiTypes.OBJECT})
    def post(self, request, handle):
        if not get_user_model().objects.filter(handle=handle, is_active=True).exists():
            return Response(status=404)
        if len(request.body) > 1024 * 1024:
            return Response({"detail": "Activity payloads must be 1 MB or smaller."}, status=413)
        payload = request.data
        if not isinstance(payload, dict) or not payload.get("id") or not payload.get("type") or not payload.get("actor"):
            return Response({"detail": "Invalid ActivityStreams activity."}, status=400)
        try:
            actor_uri = urlparse(payload["actor"])
            if actor_uri.scheme != "https" or not actor_uri.hostname or actor_uri.username or actor_uri.password:
                raise ValueError("Invalid actor URI")
            actor_host = actor_uri.hostname.lower()
            remote = RemoteInstance.objects.get(domain__iexact=actor_host, is_blocked=False)
        except (ValueError, RemoteInstance.DoesNotExist, TypeError):
            return Response({"detail": "Unknown or blocked remote actor."}, status=401)
        if not remote.public_key or not _verify_http_signature(request, remote):
            return Response({"detail": "Invalid HTTP signature."}, status=401)
        if payload["type"] not in {"Follow", "Undo"}:
            return Response({"detail": "This ActivityStreams activity type is not supported."}, status=501)
        activity_id_uri = urlparse(payload["id"]) if isinstance(payload["id"], str) else None
        if not activity_id_uri or activity_id_uri.scheme != "https" or not activity_id_uri.hostname or activity_id_uri.username or activity_id_uri.password or len(payload["id"]) > 500 or activity_id_uri.hostname.lower() != actor_host:
            return Response({"detail": "Activity IDs must be HTTPS URLs."}, status=400)
        activity, created = Activity.objects.get_or_create(activity_id=payload["id"], defaults={"activity_type": payload["type"], "actor_uri": payload["actor"], "payload": payload, "direction": "in"})
        if created and payload["type"] == "Follow":
            target_uri = payload.get("object", "")
            expected_uri = f"https://{settings.INSTANCE_DOMAIN}/federation/users/{handle}/"
            if target_uri != expected_uri:
                activity.delete()
                return Response({"detail": "Follow target is not this actor."}, status=400)
            target = get_user_model().objects.get(handle=handle)
            RemoteFollow.objects.get_or_create(actor_uri=payload["actor"], target=target, defaults={"follow_activity_id": payload["id"]})
        elif created and payload["type"] == "Undo":
            original = payload.get("object", {})
            original_id = original.get("id") if isinstance(original, dict) else original
            if original_id:
                RemoteFollow.objects.filter(actor_uri=payload["actor"], follow_activity_id=original_id).delete()
        return Response(status=202 if created else 200)

class FollowViewSet(viewsets.ModelViewSet):
    queryset = Follow.objects.none()
    serializer_class = FollowSerializer
    permission_classes = [permissions.IsAuthenticated]
    http_method_names = ["get", "post", "delete", "head", "options"]
    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):
            return Follow.objects.none()
        return Follow.objects.filter(follower=self.request.user).select_related("following")
    def perform_create(self, serializer):
        from rest_framework.exceptions import PermissionDenied
        from apps.moderation.models import UserRelation
        target = serializer.validated_data["following"]
        if UserRelation.objects.filter(kind=UserRelation.Kind.BLOCK).filter(
            Q(owner=self.request.user, target=target) | Q(owner=target, target=self.request.user)
        ).exists():
            raise PermissionDenied("A follow cannot be created while either account has blocked the other.")
        follow = serializer.save(follower=self.request.user, accepted=target.is_discoverable)
        if follow.follower_id != follow.following_id:
            from apps.core.notifications import notify
            notify(
                recipient=follow.following,
                actor=follow.follower,
                kind="follow",
                message=f"@{follow.follower.handle} followed you" if follow.accepted else f"@{follow.follower.handle} asked to follow you",
                target_type="profile",
                target_id=str(follow.follower_id),
            )
        actor_uri = f"https://{settings.INSTANCE_DOMAIN}/federation/users/{follow.follower.handle}/"
        object_uri = f"https://{settings.INSTANCE_DOMAIN}/federation/users/{follow.following.handle}/"
        activity_id = f"https://{settings.INSTANCE_DOMAIN}/federation/activities/{uuid.uuid4()}"
        Activity.objects.create(activity_id=activity_id, activity_type="Follow", actor_uri=actor_uri, direction="out", payload={"@context": "https://www.w3.org/ns/activitystreams", "id": activity_id, "type": "Follow", "actor": actor_uri, "object": object_uri})

    def perform_destroy(self, instance):
        actor_uri = f"https://{settings.INSTANCE_DOMAIN}/federation/users/{instance.follower.handle}/"
        object_uri = f"https://{settings.INSTANCE_DOMAIN}/federation/users/{instance.following.handle}/"
        original = Activity.objects.filter(actor_uri=actor_uri, activity_type="Follow", direction="out", payload__object=object_uri).order_by("-received_at").first()
        if original:
            activity_id = f"https://{settings.INSTANCE_DOMAIN}/federation/activities/{uuid.uuid4()}"
            Activity.objects.create(activity_id=activity_id, activity_type="Undo", actor_uri=actor_uri, direction="out", payload={"@context": "https://www.w3.org/ns/activitystreams", "id": activity_id, "type": "Undo", "actor": actor_uri, "object": original.payload})
        instance.delete()

    @action(detail=False, methods=["get"], url_path="requests")
    def incoming_requests(self, request):
        pending = Follow.objects.filter(following=request.user, accepted=False).select_related("follower")
        return Response([{"id": item.pk, "follower": item.follower_id, "handle": item.follower.handle, "display_name": item.follower.display_name, "created_at": item.created_at} for item in pending])

    @action(detail=True, methods=["post"], url_path="accept")
    def accept(self, request, pk=None):
        follow = get_object_or_404(Follow, pk=pk, following=request.user)
        if not follow.accepted:
            follow.accepted = True
            follow.save(update_fields=["accepted"])
            from apps.core.notifications import notify
            notify(recipient=follow.follower, actor=request.user, kind="follow", message=f"@{request.user.handle} accepted your follow request", target_type="profile", target_id=str(request.user.pk))
        return Response(FollowSerializer(follow).data)

    @action(detail=True, methods=["post"], url_path="reject")
    def reject(self, request, pk=None):
        get_object_or_404(Follow, pk=pk, following=request.user).delete()
        return Response(status=204)
