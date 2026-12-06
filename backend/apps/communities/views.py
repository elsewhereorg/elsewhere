from rest_framework import permissions, status, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response
from django.db.models import Q, Sum
from .models import World, Membership, Channel, Discussion, DiscussionReply, DiscussionVote, Question, Answer, AnswerVote
from .serializers import WorldSerializer, MembershipSerializer, ChannelSerializer, DiscussionSerializer, DiscussionReplySerializer, QuestionSerializer, AnswerSerializer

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
        serializer.save(author=self.request.user)
    def perform_update(self, serializer):
        if serializer.validated_data.get("world", serializer.instance.world) != serializer.instance.world:
            from rest_framework.exceptions import ValidationError
            raise ValidationError({"world": "A discussion cannot be moved to another World."})
        serializer.save()
    @action(detail=True, methods=["post"], permission_classes=[permissions.IsAuthenticated])
    def reply(self, request, pk=None):
        serializer = DiscussionReplySerializer(data={**_plain(request.data), "discussion": self.get_object().pk})
        serializer.is_valid(raise_exception=True)
        serializer.save(author=request.user)
        from apps.core.models import Notification
        discussion = self.get_object()
        if discussion.author_id != request.user.id:
            Notification.objects.create(recipient=discussion.author, actor=request.user, kind="discussion_reply", message=f"@{request.user.handle} replied to your discussion", target_type="discussion", target_id=str(discussion.pk))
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
        serializer.save(author=request.user)
        from apps.core.models import Notification
        if question.author_id != request.user.id:
            Notification.objects.create(recipient=question.author, actor=request.user, kind="answer", message=f"@{request.user.handle} answered your question", target_type="question", target_id=str(question.pk))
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
        answer.is_accepted = True
        answer.save(update_fields=["is_accepted"])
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
