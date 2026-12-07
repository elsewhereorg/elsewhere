from rest_framework import permissions, status, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response
from django.db.models import Q, Sum
from django.shortcuts import get_object_or_404
from rest_framework.exceptions import PermissionDenied, ValidationError
from apps.core.notifications import notify, notify_mentions


def _world_viewer(world):
    """can_view for mentions: anyone for public or unlisted Worlds, members only for private ones."""
    if world is None or world.visibility != World.Visibility.PRIVATE:
        return lambda user: True
    return lambda user: world.memberships.filter(user=user).exists()
from .models import Announcement, EventRSVP, WorldEvent, World, Membership, Channel, Discussion, DiscussionReply, DiscussionVote, Question, Answer, AnswerVote
from .serializers import AnnouncementSerializer, WorldEventSerializer, WorldMemberSerializer, WorldSerializer, MembershipSerializer, ChannelSerializer, DiscussionSerializer, DiscussionReplySerializer, QuestionSerializer, AnswerSerializer

def _plain(data):
    """Copy request data into a plain dict (QueryDict ** would yield lists)."""
    return dict(data.dict()) if hasattr(data, "dict") else dict(data)


class WorldOwnerPermission(permissions.BasePermission):
    def has_object_permission(self, request, view, obj):
        if request.method in permissions.SAFE_METHODS:
            return True
        roles = ["owner"] if request.method == "DELETE" else ["owner", "moderator"]
        return obj.memberships.filter(user=request.user, role__in=roles).exists()

class WorldViewSet(viewsets.ModelViewSet):
    serializer_class = WorldSerializer
    permission_classes = [permissions.IsAuthenticatedOrReadOnly, WorldOwnerPermission]
    lookup_field = "slug"
    search_fields = ["name", "description", "category"]
    filterset_fields = ["category", "visibility", "owner"]
    def get_queryset(self):
        qs = World.objects.select_related("owner").prefetch_related("memberships")
        if self.request.user.is_authenticated and self.request.user.is_staff:
            return qs
        # Unlisted Worlds are hidden from listings but reachable by direct link.
        levels = [World.Visibility.PUBLIC] + ([World.Visibility.UNLISTED] if self.action in {"retrieve", "join"} else [])
        if self.request.user.is_authenticated:
            return qs.filter(Q(visibility__in=levels) | Q(memberships__user=self.request.user)).distinct()
        return qs.filter(visibility__in=levels)
    def perform_create(self, serializer):
        world = serializer.save(owner=self.request.user)
        Membership.objects.create(world=world, user=self.request.user, role=Membership.Role.OWNER)

    @action(detail=True, methods=["post"], permission_classes=[permissions.IsAuthenticated])
    def join(self, request, slug=None):
        world = self.get_object()
        if world.visibility == World.Visibility.PRIVATE and not world.memberships.filter(user=request.user).exists():
            from rest_framework.exceptions import PermissionDenied
            raise PermissionDenied("This private World requires an invitation.")
        membership, created = Membership.objects.get_or_create(world=world, user=request.user)
        return Response(MembershipSerializer(membership).data, status=status.HTTP_201_CREATED if created else status.HTTP_200_OK)
    @action(detail=True, methods=["delete"], permission_classes=[permissions.IsAuthenticated])
    def leave(self, request, slug=None):
        Membership.objects.filter(world=self.get_object(), user=request.user).exclude(role=Membership.Role.OWNER).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)

    # --- management: members, roles, events and announcements -------------------------------------------

    def _role(self, world, user):
        if not user.is_authenticated:
            return None
        membership = world.memberships.filter(user=user).first()
        return membership.role if membership else None

    def _require_staff_role(self, world, *, owner_only=False):
        """Owners (and, unless owner_only, moderators) manage a World. Site staff may always step in."""
        role = self._role(world, self.request.user)
        allowed = {Membership.Role.OWNER} if owner_only else {Membership.Role.OWNER, Membership.Role.MODERATOR}
        if role not in allowed and not self.request.user.is_staff:
            raise PermissionDenied("Only this World's owner can do that." if owner_only else "Only this World's owner and moderators can do that.")
        return role

    def _world_for_reading(self):
        world = self.get_object()
        if world.visibility == World.Visibility.PRIVATE and self._role(world, self.request.user) is None and not self.request.user.is_staff:
            raise PermissionDenied("This private World's details are for members only.")
        return world

    @action(detail=True, methods=["get"], permission_classes=[permissions.AllowAny])
    def members(self, request, slug=None):
        world = self._world_for_reading()
        queryset = world.memberships.select_related("user").filter(user__is_active=True).order_by(
            models_case_role(), "joined_at",
        )
        role = request.query_params.get("role")
        if role in Membership.Role.values:
            queryset = queryset.filter(role=role)
        query = request.query_params.get("q", "").strip()
        if query:
            queryset = queryset.filter(Q(user__handle__icontains=query) | Q(user__display_name__icontains=query))
        page = self.paginate_queryset(queryset)
        data = WorldMemberSerializer(page if page is not None else queryset, many=True, context={"request": request}).data
        payload = {"viewer_role": self._role(world, request.user)}
        if page is not None:
            response = self.get_paginated_response(data)
            response.data.update(payload)
            return response
        return Response({**payload, "results": data})

    @action(detail=True, methods=["patch", "delete"], permission_classes=[permissions.IsAuthenticated], url_path=r"members/(?P<user_id>\d+)")
    def member(self, request, slug=None, user_id=None):
        world = self.get_object()
        actor_role = self._require_staff_role(world, owner_only=request.method == "PATCH")
        membership = get_object_or_404(Membership, world=world, user_id=user_id)
        if membership.role == Membership.Role.OWNER:
            raise PermissionDenied("The owner's membership cannot be changed here.")
        if request.method == "DELETE":
            if membership.role == Membership.Role.MODERATOR and actor_role != Membership.Role.OWNER and not request.user.is_staff:
                raise PermissionDenied("Only the owner can remove a moderator.")
            membership.delete()
            return Response(status=status.HTTP_204_NO_CONTENT)
        next_role = request.data.get("role")
        if next_role not in {Membership.Role.MODERATOR, Membership.Role.MEMBER}:
            raise ValidationError({"role": "Choose moderator or member."})
        if membership.role != next_role:
            membership.role = next_role
            membership.save(update_fields=["role"])
            if next_role == Membership.Role.MODERATOR:
                notify(recipient=membership.user, actor=request.user, kind="world_role", message=f"You are now a moderator of {world.name}", target_type="world", target_id=world.slug)
        return Response(WorldMemberSerializer(membership, context={"request": request}).data)

    @action(detail=True, methods=["get", "post"], permission_classes=[permissions.IsAuthenticatedOrReadOnly])
    def events(self, request, slug=None):
        if request.method == "GET":
            world = self._world_for_reading()
            queryset = world.events.select_related("created_by").prefetch_related("rsvps")
            if request.query_params.get("when") != "all":
                from django.utils import timezone
                from datetime import timedelta
                # Upcoming, plus events still running or that started within the last 6 hours when no end is set.
                now = timezone.now()
                queryset = queryset.filter(Q(ends_at__gte=now) | Q(ends_at__isnull=True, starts_at__gte=now - timedelta(hours=6)))
            return Response({"results": WorldEventSerializer(queryset[:100], many=True, context={"request": request}).data})
        world = self.get_object()
        self._require_staff_role(world)
        serializer = WorldEventSerializer(data=request.data, context={"request": request})
        serializer.is_valid(raise_exception=True)
        event = serializer.save(world=world, created_by=request.user)
        return Response(WorldEventSerializer(event, context={"request": request}).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["patch", "delete"], permission_classes=[permissions.IsAuthenticated], url_path=r"events/(?P<event_id>\d+)")
    def event(self, request, slug=None, event_id=None):
        world = self.get_object()
        self._require_staff_role(world)
        event = get_object_or_404(WorldEvent, world=world, pk=event_id)
        if request.method == "DELETE":
            event.delete()
            return Response(status=status.HTTP_204_NO_CONTENT)
        serializer = WorldEventSerializer(event, data=request.data, partial=True, context={"request": request})
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(serializer.data)

    @action(detail=True, methods=["post", "delete"], permission_classes=[permissions.IsAuthenticated], url_path=r"events/(?P<event_id>\d+)/rsvp")
    def rsvp(self, request, slug=None, event_id=None):
        world = self._world_for_reading()
        if self._role(world, request.user) is None:
            raise PermissionDenied("Join this World to respond to its events.")
        event = get_object_or_404(WorldEvent, world=world, pk=event_id)
        if request.method == "DELETE":
            EventRSVP.objects.filter(event=event, user=request.user).delete()
        else:
            response = request.data.get("response", EventRSVP.Response.GOING)
            if response not in EventRSVP.Response.values:
                raise ValidationError({"response": "Choose going or interested."})
            EventRSVP.objects.update_or_create(event=event, user=request.user, defaults={"response": response})
        return Response(WorldEventSerializer(event, context={"request": request}).data)

    @action(detail=True, methods=["get", "post"], permission_classes=[permissions.IsAuthenticatedOrReadOnly])
    def announcements(self, request, slug=None):
        if request.method == "GET":
            world = self._world_for_reading()
            queryset = world.announcements.select_related("author")[:50]
            return Response({"results": AnnouncementSerializer(queryset, many=True, context={"request": request}).data})
        world = self.get_object()
        self._require_staff_role(world)
        serializer = AnnouncementSerializer(data=request.data, context={"request": request})
        serializer.is_valid(raise_exception=True)
        announcement = serializer.save(world=world, author=request.user)
        if request.data.get("notify_members", True) not in (False, "false", "0", 0):
            members = world.memberships.select_related("user").filter(user__is_active=True).exclude(user=request.user)[:ANNOUNCEMENT_NOTIFY_LIMIT]
            for membership in members:
                notify(recipient=membership.user, actor=request.user, kind="announcement", message=f"{world.name}: {announcement.title[:180]}", target_type="world", target_id=world.slug)
        return Response(AnnouncementSerializer(announcement, context={"request": request}).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["patch", "delete"], permission_classes=[permissions.IsAuthenticated], url_path=r"announcements/(?P<announcement_id>\d+)")
    def announcement(self, request, slug=None, announcement_id=None):
        world = self.get_object()
        self._require_staff_role(world)
        announcement = get_object_or_404(Announcement, world=world, pk=announcement_id)
        if request.method == "DELETE":
            announcement.delete()
            return Response(status=status.HTTP_204_NO_CONTENT)
        serializer = AnnouncementSerializer(announcement, data=request.data, partial=True, context={"request": request})
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(serializer.data)


ANNOUNCEMENT_NOTIFY_LIMIT = 5000


def models_case_role():
    """Order members owner, moderators, then everyone else."""
    from django.db.models import Case, IntegerField, Value, When
    return Case(
        When(role=Membership.Role.OWNER, then=Value(0)),
        When(role=Membership.Role.MODERATOR, then=Value(1)),
        default=Value(2), output_field=IntegerField(),
    )

class ExternalWorldViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = World.objects.filter(visibility=World.Visibility.PUBLIC).select_related("owner").prefetch_related("memberships")
    serializer_class = WorldSerializer
    permission_classes = [permissions.AllowAny]
    lookup_field = "slug"
    search_fields = ["name", "description", "category"]

class OwnedWorldWritePermission(permissions.BasePermission):
    def has_permission(self, request, view):
        if request.method in permissions.SAFE_METHODS:
            return True
        if not request.user.is_authenticated:
            return False
        if getattr(view, "detail", False) and view.action in ["update", "partial_update", "destroy"]:
            return True
        world_id = request.data.get("world")
        if not world_id or not str(world_id).isdigit():
            return False
        if isinstance(view, DiscussionViewSet) and view.action == "create":
            return Membership.objects.filter(world_id=world_id, user=request.user).exists()
        return Membership.objects.filter(world_id=world_id, user=request.user, role__in=["owner", "moderator"]).exists()
    def has_object_permission(self, request, view, obj):
        if request.method in permissions.SAFE_METHODS:
            return True
        if isinstance(obj, Discussion) and obj.author_id == request.user.id:
            return True
        return obj.world.memberships.filter(user=request.user, role__in=["owner", "moderator"]).exists()

class ChannelViewSet(viewsets.ModelViewSet):
    queryset = Channel.objects.select_related("world").order_by("world__name", "name", "pk")
    serializer_class = ChannelSerializer
    permission_classes = [permissions.IsAuthenticatedOrReadOnly, OwnedWorldWritePermission]
    filterset_fields = ["world", "is_announcement"]
    def get_queryset(self):
        qs = super().get_queryset()
        if self.request.user.is_authenticated:
            from apps.moderation.models import UserRelation
            hidden_ids = UserRelation.objects.filter(owner=self.request.user, kind__in=["block", "mute"]).values_list("target_id", flat=True)
            blocked_by_ids = UserRelation.objects.filter(target=self.request.user, kind="block").values_list("owner_id", flat=True)
            qs = qs.exclude(world__owner_id__in=hidden_ids).exclude(world__owner_id__in=blocked_by_ids)
        if not self.request.user.is_authenticated:
            return qs.filter(world__visibility=World.Visibility.PUBLIC)
        return qs.filter(Q(world__visibility=World.Visibility.PUBLIC) | Q(world__memberships__user=self.request.user)).distinct()
    def perform_update(self, serializer):
        if serializer.validated_data.get("world", serializer.instance.world) != serializer.instance.world:
            from rest_framework.exceptions import ValidationError
            raise ValidationError({"world": "A channel cannot be moved to another World."})
        serializer.save()

class DiscussionViewSet(viewsets.ModelViewSet):
    queryset = Discussion.objects.select_related("author", "world").prefetch_related("replies", "votes")
    serializer_class = DiscussionSerializer
    permission_classes = [permissions.IsAuthenticatedOrReadOnly, OwnedWorldWritePermission]
    search_fields = ["title", "body"]
    filterset_fields = ["world", "channel", "author"]
    def get_permissions(self):
        if self.action in ["reply", "vote"]:
            return [permissions.IsAuthenticated()]
        return super().get_permissions()
    def get_queryset(self):
        qs = super().get_queryset()
        if self.request.user.is_authenticated:
            from apps.moderation.models import UserRelation
            hidden_ids = UserRelation.objects.filter(owner=self.request.user, kind__in=["block", "mute"]).values_list("target_id", flat=True)
            blocked_by_ids = UserRelation.objects.filter(target=self.request.user, kind="block").values_list("owner_id", flat=True)
            qs = qs.exclude(author_id__in=hidden_ids).exclude(author_id__in=blocked_by_ids)
        if self.request.user.is_authenticated and self.request.user.is_staff:
            return qs
        if self.request.user.is_authenticated:
            return qs.filter(Q(world__visibility=World.Visibility.PUBLIC) | Q(world__memberships__user=self.request.user)).distinct()
        return qs.filter(world__visibility=World.Visibility.PUBLIC)
    def perform_create(self, serializer):
        channel = serializer.validated_data.get("channel")
        world = serializer.validated_data.get("world")
        if channel is not None and channel.world_id != getattr(world, "pk", None):
            raise ValidationError({"channel": "Choose a channel in this World."})
        if channel is not None and channel.is_announcement and not Membership.objects.filter(world=world, user=self.request.user, role__in=["owner", "moderator"]).exists():
            raise PermissionDenied("Only owners and moderators can post in an announcement channel.")
        discussion = serializer.save(author=self.request.user)
        actor = self.request.user
        notify_mentions(actor=actor, text=f"{discussion.title}\n{discussion.body}", message=f"@{actor.handle} mentioned you in a discussion", target_type="discussion", target_id=discussion.pk, can_view=_world_viewer(discussion.world))
    def perform_update(self, serializer):
        if serializer.validated_data.get("world", serializer.instance.world) != serializer.instance.world:
            raise ValidationError({"world": "A discussion cannot be moved to another World."})
        serializer.save()
    @action(detail=True, methods=["post"], permission_classes=[permissions.IsAuthenticated])
    def reply(self, request, pk=None):
        serializer = DiscussionReplySerializer(data={**_plain(request.data), "discussion": self.get_object().pk})
        serializer.is_valid(raise_exception=True)
        reply = serializer.save(author=request.user)
        discussion = self.get_object()
        notified = set()
        if notify(recipient=discussion.author, actor=request.user, kind="discussion_reply", message=f"@{request.user.handle} replied to your discussion", target_type="discussion", target_id=discussion.pk):
            notified.add(discussion.author_id)
        notify_mentions(actor=request.user, text=reply.body, message=f"@{request.user.handle} mentioned you in a discussion", target_type="discussion", target_id=discussion.pk, can_view=_world_viewer(discussion.world), skip_ids=notified)
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"], permission_classes=[permissions.IsAuthenticated])
    def vote(self, request, pk=None):
        value = request.data.get("value")
        if isinstance(value, bool) or str(value) not in ("1", "-1"):
            from rest_framework.exceptions import ValidationError
            raise ValidationError({"value": "Choose an upvote (1) or downvote (-1)."})
        value = int(value)
        existing = DiscussionVote.objects.filter(discussion=self.get_object(), user=request.user).first()
        if existing and existing.value == value:
            existing.delete()
            viewer_vote = 0
        elif existing:
            existing.value = value
            existing.save(update_fields=["value", "updated_at"])
            viewer_vote = value
        else:
            DiscussionVote.objects.create(discussion=self.get_object(), user=request.user, value=value)
            viewer_vote = value
        score = self.get_object().votes.aggregate(score=Sum("value"))["score"] or 0
        return Response({"viewer_vote": viewer_vote, "vote_score": score})

class QuestionViewSet(viewsets.ModelViewSet):
    queryset = Question.objects.select_related("author", "world").prefetch_related("answers")
    serializer_class = QuestionSerializer
    permission_classes = [permissions.IsAuthenticatedOrReadOnly]
    search_fields = ["title", "body"]
    filterset_fields = ["author", "world"]
    def get_queryset(self):
        qs = super().get_queryset()
        if self.request.user.is_authenticated:
            from apps.moderation.models import UserRelation
            hidden_ids = UserRelation.objects.filter(owner=self.request.user, kind__in=["block", "mute"]).values_list("target_id", flat=True)
            blocked_by_ids = UserRelation.objects.filter(target=self.request.user, kind="block").values_list("owner_id", flat=True)
            qs = qs.exclude(author_id__in=hidden_ids).exclude(author_id__in=blocked_by_ids)
        if self.request.user.is_authenticated and self.request.user.is_staff:
            return qs
        if self.request.user.is_authenticated:
            return qs.filter(Q(world__isnull=True) | Q(world__visibility=World.Visibility.PUBLIC) | Q(world__memberships__user=self.request.user)).distinct()
        return qs.filter(Q(world__isnull=True) | Q(world__visibility=World.Visibility.PUBLIC))
    def perform_create(self, serializer):
        world = serializer.validated_data.get("world")
        if world and world.visibility == World.Visibility.PRIVATE and not world.memberships.filter(user=self.request.user).exists():
            from rest_framework.exceptions import PermissionDenied
            raise PermissionDenied("Join this private World before posting a question.")
        serializer.save(author=self.request.user)

    def get_permissions(self):
        if self.action in ["update", "partial_update", "destroy", "answer_vote"]:
            return [permissions.IsAuthenticated()]
        return super().get_permissions()

    def perform_update(self, serializer):
        if serializer.instance.author_id != self.request.user.id and not self.request.user.is_staff:
            from rest_framework.exceptions import PermissionDenied
            raise PermissionDenied("You can only edit your own question.")
        # Same rule as discussions. Creating a question checks private-World membership; moving one on update
        # would skip that check, so a question stays in the World it was asked in.
        if serializer.validated_data.get("world", serializer.instance.world) != serializer.instance.world:
            from rest_framework.exceptions import ValidationError
            raise ValidationError({"world": "A question cannot be moved to another World."})
        serializer.save()

    def perform_destroy(self, instance):
        if instance.author_id != self.request.user.id and not self.request.user.is_staff:
            from rest_framework.exceptions import PermissionDenied
            raise PermissionDenied("You can only delete your own question.")
        instance.delete()
    @action(detail=True, methods=["post"], permission_classes=[permissions.IsAuthenticated])
    def answer(self, request, pk=None):
        question = self.get_object()
        serializer = AnswerSerializer(data={**_plain(request.data), "question": question.pk})
        serializer.is_valid(raise_exception=True)
        answer = serializer.save(author=request.user)
        notified = set()
        if notify(recipient=question.author, actor=request.user, kind="answer", message=f"@{request.user.handle} answered your question", target_type="question", target_id=question.pk):
            notified.add(question.author_id)
        notify_mentions(actor=request.user, text=answer.body, message=f"@{request.user.handle} mentioned you in an answer", target_type="question", target_id=question.pk, can_view=_world_viewer(question.world), skip_ids=notified)
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"], permission_classes=[permissions.IsAuthenticated], url_path="accept-answer")
    def accept_answer(self, request, pk=None):
        question = self.get_object()
        if question.author_id != request.user.id and not request.user.is_staff:
            from rest_framework.exceptions import PermissionDenied
            raise PermissionDenied("Only the question author can accept an answer.")
        answer_id = request.data.get("answer")
        answer = question.answers.filter(pk=answer_id).first() if str(answer_id).isdigit() else None
        if answer is None:
            from rest_framework.exceptions import ValidationError
            raise ValidationError({"answer": "Choose an answer belonging to this question."})
        question.answers.exclude(pk=answer.pk).update(is_accepted=False)
        was_accepted = answer.is_accepted
        answer.is_accepted = True
        answer.save(update_fields=["is_accepted"])
        if not was_accepted:
            notify(recipient=answer.author, actor=request.user, kind="answer_accepted", message=f"@{request.user.handle} accepted your answer", target_type="question", target_id=question.pk)
        return Response(AnswerSerializer(answer).data)

    @action(detail=True, methods=["post"], permission_classes=[permissions.IsAuthenticated], url_path="vote-answer")
    def answer_vote(self, request, pk=None):
        if isinstance(request.data.get("value"), bool) or str(request.data.get("value")) not in ("1", "-1"):
            from rest_framework.exceptions import ValidationError
            raise ValidationError({"value": "Choose an upvote (1) or downvote (-1)."})
        question = self.get_object()
        answer = question.answers.filter(pk=request.data.get("answer")).first() if str(request.data.get("answer")).isdigit() else None
        if answer is None:
            from rest_framework.exceptions import ValidationError
            raise ValidationError({"answer": "Choose an answer belonging to this question."})
        value = int(request.data["value"])
        existing = AnswerVote.objects.filter(answer=answer, user=request.user).first()
        if existing and existing.value == value:
            existing.delete()
            viewer_vote = 0
        elif existing:
            existing.value = value
            existing.save(update_fields=["value", "updated_at"])
            viewer_vote = value
        else:
            AnswerVote.objects.create(answer=answer, user=request.user, value=value)
            viewer_vote = value
        score = answer.votes.aggregate(score=Sum("value"))["score"] or 0
        return Response({"viewer_vote": viewer_vote, "vote_score": score})


class AnswerOwnerPermission(permissions.BasePermission):
    def has_object_permission(self, request, view, obj):
        return request.method in permissions.SAFE_METHODS or obj.author_id == request.user.id


class AnswerViewSet(viewsets.ModelViewSet):
    serializer_class = AnswerSerializer
    permission_classes = [permissions.IsAuthenticated, AnswerOwnerPermission]
    http_method_names = ["get", "patch", "delete", "head", "options"]
    filterset_fields = ["author", "question"]

    def get_queryset(self):
        if not self.request.user.is_authenticated:
            return Answer.objects.none()
        return Answer.objects.filter(author=self.request.user).select_related("question", "author").order_by("-created_at", "-pk")
