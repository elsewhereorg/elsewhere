from django.db.models import Case, Count, Exists, IntegerField, OuterRef, Q, Subquery, Value, When
from django.db.models.functions import Coalesce
from django.contrib.auth import get_user_model
from django.http import Http404
from django.utils import timezone
from datetime import timedelta
from rest_framework import generics, permissions, status, viewsets
from rest_framework.views import APIView
from rest_framework.exceptions import NotAuthenticated, ValidationError, PermissionDenied
from rest_framework.decorators import action
from rest_framework.response import Response
from .models import ArticleComment, Post, Moment, MomentComment, MomentLike, MomentView, BlogArticle, BlogProfile, PostReaction, PostBookmark, RecommendationControl
from apps.core.notifications import notify, notify_mentions, notify_once
from .serializers import ArticleCommentSerializer, post_is_shareable, viewer_hidden_author_ids, PostSerializer, MomentSerializer, MomentAuthorSerializer, MomentCommentSerializer, BlogArticleSerializer, BlogProfileSerializer
from .recommendations import rank_for_user


class RecommendationControlView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        controls = RecommendationControl.objects.filter(user=request.user).select_related("target_author")
        return Response({"results": [{
            "id": item.pk, "kind": item.kind, "post": item.post_id, "moment": item.moment_id,
            "author": item.target_author_id, "topic": item.topic, "created_at": item.created_at,
        } for item in controls]})

    def post(self, request):
        kind = request.data.get("kind")
        if kind not in RecommendationControl.Kind.values:
            raise ValidationError({"kind": "Choose not_interested, hide_author, or mute_topic."})
        values = {"user": request.user, "kind": kind}
        if kind == RecommendationControl.Kind.NOT_INTERESTED:
            post_id, moment_id = request.data.get("post"), request.data.get("moment")
            if bool(post_id) == bool(moment_id):
                raise ValidationError({"detail": "Choose exactly one post or Moment."})
            if post_id:
                post = Post.objects.filter(pk=post_id, visibility=Post.Visibility.PUBLIC).first()
                if not post or post.author_id == request.user.id:
                    raise ValidationError({"post": "That post cannot be added to recommendation feedback."})
                values["post"] = post
            else:
                moment = Moment.objects.filter(pk=moment_id, kind="post", visibility=Moment.Visibility.PUBLIC).first()
                if not moment or moment.author_id == request.user.id:
                    raise ValidationError({"moment": "That Moment cannot be added to recommendation feedback."})
                values["moment"] = moment
        elif kind == RecommendationControl.Kind.HIDE_AUTHOR:
            author = get_user_model().objects.filter(pk=request.data.get("author"), is_active=True).first()
            if not author or author.pk == request.user.pk:
                raise ValidationError({"author": "Choose another active account."})
            values["target_author"] = author
        else:
            topic = request.data.get("topic", "")
            if not isinstance(topic, str) or not 2 <= len(topic.strip()) <= 60:
                raise ValidationError({"topic": "Enter a topic between 2 and 60 characters."})
            values["topic"] = topic.strip().lstrip("#").casefold()
            if len(values["topic"]) < 2:
                raise ValidationError({"topic": "Enter a topic between 2 and 60 characters."})
        control, _ = RecommendationControl.objects.get_or_create(**values)
        return Response({"id": control.pk, "kind": control.kind, "topic": control.topic}, status=status.HTTP_201_CREATED)

    def delete(self, request, pk):
        deleted, _ = RecommendationControl.objects.filter(pk=pk, user=request.user).delete()
        if not deleted:
            raise Http404
        return Response(status=status.HTTP_204_NO_CONTENT)

class ExternalPostViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = Post.objects.filter(
        visibility=Post.Visibility.PUBLIC, author__is_active=True, author__is_discoverable=True,
    ).filter(Q(world__isnull=True) | Q(world__visibility="public")).select_related("author", "world")
    serializer_class = PostSerializer
    permission_classes = [permissions.AllowAny]
    search_fields = ["body", "author__handle"]

class OwnerOrReadOnly(permissions.BasePermission):
    def has_object_permission(self, request, view, obj):
        # Interaction actions (like, comment, view) are open to anyone who can see the object; each checks its own rules.
        if getattr(view, "action", None) in getattr(view, "interaction_actions", ()):
            return True
        return request.method in permissions.SAFE_METHODS or obj.author_id == request.user.id

class PostViewSet(viewsets.ModelViewSet):
    queryset = Post.objects.select_related("author", "world", "repost_of__author", "repost_of__world").prefetch_related("reactions", "bookmarks")
    serializer_class = PostSerializer
    permission_classes = [permissions.IsAuthenticatedOrReadOnly, OwnerOrReadOnly]
    search_fields = ["body", "author__handle"]
    filterset_fields = ["world", "visibility", "reply_to", "author", "repost_of"]
    def get_queryset(self):
        qs = super().get_queryset()
        if not self.request.user.is_authenticated:
            return qs.filter(visibility=Post.Visibility.PUBLIC).filter(Q(world__isnull=True) | Q(world__visibility="public"))
        from apps.moderation.models import UserRelation
        blocked_ids = UserRelation.objects.filter(kind=UserRelation.Kind.BLOCK, owner=self.request.user).values_list("target_id", flat=True)
        blocked_by_ids = UserRelation.objects.filter(kind=UserRelation.Kind.BLOCK, target=self.request.user).values_list("owner_id", flat=True)
        muted_ids = UserRelation.objects.filter(kind=UserRelation.Kind.MUTE, owner=self.request.user).values_list("target_id", flat=True)
        visible_world = Q(world__isnull=True) | Q(world__visibility="public") | Q(world__memberships__user=self.request.user)
        visible_to_user = Q(visibility=Post.Visibility.PUBLIC) | Q(author=self.request.user) | Q(
            visibility=Post.Visibility.FOLLOWERS,
            author__followers__follower=self.request.user,
            author__followers__accepted=True,
        )
        return qs.exclude(author_id__in=blocked_ids).exclude(author_id__in=blocked_by_ids).exclude(author_id__in=muted_ids).filter(visible_world & visible_to_user).distinct()
    def _shareable_original(self, post):
        """Resolve a repost target to the original post and check the viewer may share it."""
        if post.repost_of_id and not post.body:
            post = post.repost_of  # reposting a plain repost shares the original
        if not self.get_queryset().filter(pk=post.pk).exists() or not post_is_shareable(post):
            raise PermissionDenied("Only public posts you can see can be reposted or quoted.")
        return post

    def perform_create(self, serializer):
        reply_to = serializer.validated_data.get("reply_to")
        if reply_to and not self.get_queryset().filter(pk=reply_to.pk).exists():
            raise PermissionDenied("You cannot reply to a post you cannot view.")
        repost_of = serializer.validated_data.get("repost_of")
        world = serializer.validated_data.get("world")
        visibility = serializer.validated_data.get("visibility", Post.Visibility.PUBLIC)
        if repost_of:
            repost_of = self._shareable_original(repost_of)
            if not serializer.validated_data.get("body"):
                raise ValidationError({"body": "Use the repost action for a repost without a comment."})
        if reply_to:
            # Replies inherit the parent post's audience and World. Otherwise a
            # reply to a followers-only/private post could accidentally become
            # public even though the author was allowed to see the parent.
            visibility = reply_to.visibility
            world = reply_to.world
        if world and world.visibility != "public" and not world.memberships.filter(user=self.request.user).exists():
            raise PermissionDenied("Join this World before publishing to it.")
        post = serializer.save(author=self.request.user, visibility=visibility, world=world, repost_of=repost_of)
        actor = self.request.user
        notified = set()
        if post.reply_to_id:
            if notify(recipient=post.reply_to.author, actor=actor, kind="post_reply", message=f"@{actor.handle} replied to your post", target_type="post", target_id=post.reply_to_id):
                notified.add(post.reply_to.author_id)
        if repost_of:
            if notify(recipient=repost_of.author, actor=actor, kind="quote", message=f"@{actor.handle} quoted your post", target_type="post", target_id=post.pk):
                notified.add(repost_of.author_id)
        notify_mentions(
            actor=actor, text=post.body, message=f"@{actor.handle} mentioned you in a post", target_type="post", target_id=post.pk,
            can_view=lambda user: self._user_can_view(user, post), skip_ids=notified,
        )

    @staticmethod
    def _user_can_view(user, post):
        if post.world_id and post.world.visibility != "public" and not post.world.memberships.filter(user=user).exists():
            return False
        if post.visibility == Post.Visibility.PUBLIC:
            return True
        if post.visibility == Post.Visibility.FOLLOWERS:
            from apps.federation.models import Follow
            return Follow.objects.filter(follower=user, following=post.author, accepted=True).exists()
        return False

    def perform_update(self, serializer):
        instance, data = serializer.instance, serializer.validated_data
        if "reply_to" in data and data["reply_to"] != instance.reply_to:
            raise ValidationError({"reply_to": "A post cannot be moved to a different thread."})
        if instance.reply_to_id:
            parent = instance.reply_to
            if data.get("visibility", instance.visibility) != parent.visibility or data.get("world", instance.world) != parent.world:
                raise ValidationError({"visibility": "Replies share the audience of the post they reply to."})
        else:
            world = data.get("world", instance.world)
            if world and world != instance.world and world.visibility != "public" and not world.memberships.filter(user=self.request.user).exists():
                raise PermissionDenied("Join this World before publishing to it.")
        serializer.save()

    @action(detail=False, methods=["get"], url_path="feed")
    def feed(self, request):
        timeline = request.query_params.get("timeline", "for-you")
        if timeline not in {"for-you", "following"}:
            raise ValidationError({"timeline": "Choose for-you or following."})
        if timeline == "following" and not request.user.is_authenticated:
            raise NotAuthenticated("Sign in to see posts from people you follow.")
        queryset = self.get_queryset().filter(reply_to__isnull=True).exclude(visibility=Post.Visibility.PRIVATE)
        # A plain repost of someone the viewer has hidden, or of a post no longer public, would be an empty card.
        hidden = viewer_hidden_author_ids(request)
        queryset = queryset.exclude(Q(body="") & (Q(repost_of__author_id__in=hidden) | ~Q(repost_of__visibility=Post.Visibility.PUBLIC) | Q(repost_of__author__is_active=False)))
        if timeline == "following":
            from apps.federation.models import Follow
            following_ids = Follow.objects.filter(follower=request.user, accepted=True).values_list("following_id", flat=True)
            queryset = queryset.filter(author_id__in=following_ids).exclude(author=request.user)
        else:
            queryset = queryset.filter(visibility=Post.Visibility.PUBLIC)
            if request.user.is_authenticated:
                queryset = queryset.exclude(author=request.user)
        if timeline == "for-you":
            if request.user.is_authenticated:
                controls = RecommendationControl.objects.filter(user=request.user)
                dismissed = controls.filter(kind=RecommendationControl.Kind.NOT_INTERESTED, post__isnull=False).values_list("post_id", flat=True)
                hidden_authors = controls.filter(kind=RecommendationControl.Kind.HIDE_AUTHOR, target_author__isnull=False).values_list("target_author_id", flat=True)
                queryset = queryset.exclude(Q(pk__in=dismissed) | Q(repost_of_id__in=dismissed))
                queryset = queryset.exclude(Q(author_id__in=hidden_authors) | Q(repost_of__author_id__in=hidden_authors))
                muted_topics = controls.filter(kind=RecommendationControl.Kind.MUTE_TOPIC).values_list("topic", flat=True)
                muted_content = Q(pk__in=[])
                for topic in muted_topics:
                    muted_content |= Q(body__icontains=topic) | Q(repost_of__body__icontains=topic)
                queryset = queryset.exclude(muted_content)
            queryset = queryset.annotate(
                _rec_likes=Count("reactions", filter=Q(reactions__kind="like"), distinct=True),
                _rec_replies=Count("replies", distinct=True),
                _rec_reposts=Count("reposts", distinct=True),
            )
            queryset = rank_for_user(
                list(queryset), request.user,
                text=lambda item: item.body or (item.repost_of.body if item.repost_of_id else ""),
                author_id=lambda item: item.author_id,
                engagement=lambda item: item._rec_likes + item._rec_replies + item._rec_reposts,
            )
        page = self.paginate_queryset(queryset)
        serializer = self.get_serializer(page if page is not None else queryset, many=True)
        return self.get_paginated_response(serializer.data) if page is not None else Response(serializer.data)

    @action(detail=True, methods=["post"], permission_classes=[permissions.IsAuthenticated])
    def like(self, request, pk=None):
        post = self.get_object()
        reaction, created = PostReaction.objects.get_or_create(post=post, user=request.user, kind="like")
        if not created:
            reaction.delete()
        elif post.author_id != request.user.id:
            notify_once(recipient=post.author, actor=request.user, kind="like", message=f"@{request.user.handle} liked your post", target_type="post", target_id=str(post.pk))
        return Response({"liked": created, "like_count": post.reactions.filter(kind="like").count()})

    @action(detail=True, methods=["post"], permission_classes=[permissions.IsAuthenticated])
    def repost(self, request, pk=None):
        """Toggle a plain repost of this post (or of the original, when this is itself a plain repost)."""
        original = self._shareable_original(self.get_object())
        existing = Post.objects.filter(author=request.user, repost_of=original, body="").first()
        if existing:
            existing.delete()
            reposted = False
        else:
            Post.objects.create(author=request.user, repost_of=original, body="", visibility=Post.Visibility.PUBLIC)
            reposted = True
            notify(recipient=original.author, actor=request.user, kind="repost", message=f"@{request.user.handle} reposted your post", target_type="post", target_id=original.pk)
        return Response({"id": original.pk, "reposted": reposted, "repost_count": original.reposts.count()})

    @action(detail=True, methods=["post"], permission_classes=[permissions.IsAuthenticated])
    def bookmark(self, request, pk=None):
        post = self.get_object()
        _, created = PostBookmark.objects.get_or_create(post=post, user=request.user)
        return Response({"bookmarked": True, "created": created})

    @action(detail=True, methods=["delete"], permission_classes=[permissions.IsAuthenticated])
    def unbookmark(self, request, pk=None):
        PostBookmark.objects.filter(post=self.get_object(), user=request.user).delete()
        return Response(status=204)

def _count(model, field="moment"):
    return Coalesce(Subquery(model.objects.filter(**{field: OuterRef("pk")}).order_by().values(field).annotate(c=Count("pk")).values("c")[:1]), 0)


class MomentViewSet(viewsets.ModelViewSet):
    serializer_class = MomentSerializer
    permission_classes = [permissions.IsAuthenticatedOrReadOnly, OwnerOrReadOnly]
    filterset_fields = ["author", "visibility", "kind"]
    interaction_actions = ("like", "comments", "delete_comment", "view")

    def get_queryset(self):
        user = self.request.user
        qs = Moment.objects.select_related("author").annotate(
            like_count=_count(MomentLike), comment_count=_count(MomentComment),
        ).order_by("-created_at", "-pk")
        if not user.is_authenticated:
            return qs.annotate(liked=Value(False), viewed=Value(False)).filter(Q(expires_at__isnull=True) | Q(expires_at__gt=timezone.now()), visibility=Moment.Visibility.PUBLIC)
        from apps.moderation.models import UserRelation
        blocked_ids = UserRelation.objects.filter(kind=UserRelation.Kind.BLOCK, owner=user).values_list("target_id", flat=True)
        blocked_by_ids = UserRelation.objects.filter(kind=UserRelation.Kind.BLOCK, target=user).values_list("owner_id", flat=True)
        muted_ids = UserRelation.objects.filter(kind=UserRelation.Kind.MUTE, owner=user).values_list("target_id", flat=True)
        qs = qs.annotate(
            liked=Exists(MomentLike.objects.filter(moment=OuterRef("pk"), user=user)),
            viewed=Exists(MomentView.objects.filter(moment=OuterRef("pk"), viewer=user)),
        ).filter(
            (Q(expires_at__isnull=True) | Q(expires_at__gt=timezone.now()) | Q(author=user))
            & (Q(visibility=Moment.Visibility.PUBLIC)
            | Q(author=user)
            | Q(visibility=Moment.Visibility.FOLLOWERS, author__followers__follower=user, author__followers__accepted=True))
        ).exclude(author_id__in=blocked_ids).exclude(author_id__in=blocked_by_ids).exclude(author_id__in=muted_ids).distinct()
        scope = self.request.query_params.get("scope")
        if self.action == "list" and scope in {"following", "recommended", "everyone"}:
            if user.is_authenticated:
                qs = qs.exclude(author=user)
            if scope in {"recommended", "everyone"}:
                qs = qs.filter(visibility=Moment.Visibility.PUBLIC)
                if user.is_authenticated:
                    controls = RecommendationControl.objects.filter(user=user)
                    dismissed = controls.filter(kind=RecommendationControl.Kind.NOT_INTERESTED, moment__isnull=False).values_list("moment_id", flat=True)
                    hidden_authors = controls.filter(kind=RecommendationControl.Kind.HIDE_AUTHOR, target_author__isnull=False).values_list("target_author_id", flat=True)
                    qs = qs.exclude(pk__in=dismissed).exclude(author_id__in=hidden_authors)
                    muted_topics = controls.filter(kind=RecommendationControl.Kind.MUTE_TOPIC).values_list("topic", flat=True)
                    muted_content = Q(pk__in=[])
                    for topic in muted_topics:
                        muted_content |= Q(caption__icontains=topic) | Q(alt_text__icontains=topic)
                    qs = qs.exclude(muted_content)
        if self.action == "list" and scope == "following":
            from apps.federation.models import Follow
            followed = Follow.objects.filter(follower=user, accepted=True).values_list("following_id", flat=True)
            qs = qs.filter(author_id__in=followed)
        return qs

    def list(self, request, *args, **kwargs):
        queryset = self.filter_queryset(self.get_queryset())
        if request.query_params.get("scope") in {"recommended", "everyone"}:
            queryset = rank_for_user(
                list(queryset), request.user,
                text=lambda item: f"{item.caption} {item.alt_text}",
                author_id=lambda item: item.author_id,
                engagement=lambda item: item.like_count + item.comment_count,
            )
        page = self.paginate_queryset(queryset)
        serializer = self.get_serializer(page if page is not None else queryset, many=True)
        return self.get_paginated_response(serializer.data) if page is not None else Response(serializer.data)

    def perform_create(self, serializer):
        kind = serializer.validated_data.get("kind", "post")
        # Stories vanish after a day; posts stay until deleted. Clients cannot choose either.
        serializer.save(author=self.request.user, kind=kind, expires_at=timezone.now() + timedelta(hours=24) if kind == "story" else None)

    def perform_destroy(self, instance):
        if instance.media:
            instance.media.delete(save=False)
        instance.delete()

    @action(detail=False, methods=["get"], url_path="stories")
    def stories(self, request):
        """Active Stories from people you follow and yourself, grouped by author (unseen first)."""
        if not request.user.is_authenticated:
            return Response({"results": []})
        from apps.federation.models import Follow
        followed = Follow.objects.filter(follower=request.user, accepted=True).values_list("following_id", flat=True)
        stories = self.get_queryset().filter(kind="story", expires_at__gt=timezone.now(), author_id__in=followed).exclude(author=request.user).order_by("created_at", "pk")
        groups = {}
        for story in stories:
            groups.setdefault(story.author_id, []).append(story)
        results = []
        for author_id, items in groups.items():
            serialized = MomentSerializer(items, many=True, context={"request": request}).data
            results.append({
                "author": MomentAuthorSerializer(items[0].author, context={"request": request}).data,
                "own": False,
                "has_unseen": any(not story.viewed for story in items),
                "latest": items[-1].created_at,
                "stories": serialized,
            })
        results.sort(key=lambda group: (not group["has_unseen"], -group["latest"].timestamp()))
        return Response({"results": results})

    @action(detail=True, methods=["post", "delete"], url_path="like")
    def like(self, request, pk=None):
        moment = self.get_object()
        if request.method == "POST":
            _, created = MomentLike.objects.get_or_create(moment=moment, user=request.user)
            if created and moment.author_id != request.user.id:
                notify_once(recipient=moment.author, actor=request.user, kind="like", message=f"@{request.user.handle} liked your Moment", target_type="moment", target_id=str(moment.pk))
        else:
            MomentLike.objects.filter(moment=moment, user=request.user).delete()
        return Response({"liked": request.method == "POST", "like_count": moment.likes.count()})

    @action(detail=True, methods=["get", "post"], url_path="comments")
    def comments(self, request, pk=None):
        moment = self.get_object()
        if request.method == "GET":
            queryset = moment.comments.select_related("author")[:200]
            return Response({"results": MomentCommentSerializer(queryset, many=True, context={"request": request}).data})
        if not request.user.is_authenticated:
            raise NotAuthenticated()
        serializer = MomentCommentSerializer(data=request.data, context={"request": request})
        serializer.is_valid(raise_exception=True)
        comment = serializer.save(moment=moment, author=request.user)
        if moment.author_id != request.user.id:
            notify(recipient=moment.author, actor=request.user, kind="comment", message=f"@{request.user.handle} commented on your Moment", target_type="moment", target_id=str(moment.pk))
        return Response(MomentCommentSerializer(comment, context={"request": request}).data, status=201)

    @action(detail=True, methods=["delete"], url_path=r"comments/(?P<comment_id>\d+)")
    def delete_comment(self, request, pk=None, comment_id=None):
        moment = self.get_object()
        comment = moment.comments.filter(pk=comment_id).first()
        if comment is None:
            raise Http404
        if request.user.id not in {comment.author_id, moment.author_id}:
            raise PermissionDenied("You can only delete your own comments, or comments on your own Moments.")
        comment.delete()
        return Response(status=204)

    @action(detail=True, methods=["post"], url_path="view")
    def view(self, request, pk=None):
        moment = self.get_object()
        if request.user.is_authenticated and moment.author_id != request.user.id and moment.kind == "story":
            MomentView.objects.get_or_create(moment=moment, viewer=request.user)
        return Response(status=204)

    @action(detail=True, methods=["get"], url_path="viewers")
    def viewers(self, request, pk=None):
        moment = self.get_object()
        if moment.author_id != request.user.id:
            raise PermissionDenied("Only the author can see who viewed a Story.")
        people = [view.viewer for view in moment.views.select_related("viewer").order_by("-viewed_at")[:200]]
        return Response({"results": MomentAuthorSerializer(people, many=True, context={"request": request}).data})

class SlugLookupMixin:
    """Article slugs are unique per author, so resolve duplicates instead of crashing."""
    def get_object(self):
        slug = self.kwargs[self.lookup_url_kwarg or self.lookup_field]
        queryset = self.filter_queryset(self.get_queryset()).filter(slug=slug)
        user = self.request.user
        if user.is_authenticated:
            queryset = queryset.order_by(Case(When(author=user, then=0), default=1, output_field=IntegerField()), "-published_at", "-pk")
        else:
            queryset = queryset.order_by("-published_at", "-pk")
        obj = queryset.first()
        if obj is None:
            raise Http404
        self.check_object_permissions(self.request, obj)
        return obj


class BlogArticleViewSet(SlugLookupMixin, viewsets.ModelViewSet):
    queryset = BlogArticle.objects.select_related("author")
    serializer_class = BlogArticleSerializer
    permission_classes = [permissions.IsAuthenticatedOrReadOnly, OwnerOrReadOnly]
    lookup_field = "slug"
    search_fields = ["title", "excerpt", "body", "tags"]
    filterset_fields = ["status", "author", "blog"]
    interaction_actions = ("comments", "delete_comment")
    def get_queryset(self):
        qs = super().get_queryset()
        if self.request.user.is_authenticated:
            from apps.moderation.models import UserRelation
            blocked_ids = UserRelation.objects.filter(kind=UserRelation.Kind.BLOCK, owner=self.request.user).values_list("target_id", flat=True)
            blocked_by_ids = UserRelation.objects.filter(kind=UserRelation.Kind.BLOCK, target=self.request.user).values_list("owner_id", flat=True)
            muted_ids = UserRelation.objects.filter(kind=UserRelation.Kind.MUTE, owner=self.request.user).values_list("target_id", flat=True)
            visible = qs.exclude(author_id__in=blocked_ids).exclude(author_id__in=blocked_by_ids).exclude(author_id__in=muted_ids)
            return visible.filter(status=BlogArticle.Status.PUBLISHED) | visible.filter(author=self.request.user)
        return qs.filter(status=BlogArticle.Status.PUBLISHED)
    def perform_create(self, serializer):
        blog = serializer.validated_data.get("blog") or BlogProfile.objects.filter(owner=self.request.user).first()
        if blog is None:
            blog = BlogProfile.objects.create(owner=self.request.user, title=f"{self.request.user.display_name or self.request.user.handle}'s Blog")
        article = serializer.save(author=self.request.user, blog=blog)
        if article.status == BlogArticle.Status.PUBLISHED and not article.published_at:
            article.published_at = timezone.now()
            article.scheduled_at = None
            article.save(update_fields=["published_at", "scheduled_at"])

    def perform_update(self, serializer):
        previous_status = serializer.instance.status
        article = serializer.save()
        if article.status in {BlogArticle.Status.DRAFT, BlogArticle.Status.SCHEDULED}:
            article.published_at = None
            article.save(update_fields=["published_at"])
        elif article.status == BlogArticle.Status.PUBLISHED and (previous_status != BlogArticle.Status.PUBLISHED or not article.published_at):
            article.published_at = timezone.now()
            article.scheduled_at = None
            article.save(update_fields=["published_at", "scheduled_at"])

    def perform_destroy(self, instance):
        if instance.cover:
            instance.cover.delete(save=False)
        instance.delete()

    @action(detail=True, methods=["get", "post"], url_path="comments")
    def comments(self, request, slug=None):
        article = self.get_object()
        if article.status != BlogArticle.Status.PUBLISHED:
            raise Http404
        if request.method == "GET":
            hidden = viewer_hidden_author_ids(request)
            queryset = article.comments.select_related("author", "article").exclude(author_id__in=hidden)[:500]
            return Response({"comments_enabled": article.comments_enabled, "results": ArticleCommentSerializer(queryset, many=True, context={"request": request}).data})
        if not request.user.is_authenticated:
            raise NotAuthenticated()
        if not article.comments_enabled:
            raise PermissionDenied("Comments are turned off for this article.")
        serializer = ArticleCommentSerializer(data=request.data, context={"request": request, "article": article})
        serializer.is_valid(raise_exception=True)
        parent = serializer.validated_data.get("parent")
        if parent is not None and parent.author_id in viewer_hidden_author_ids(request):
            raise PermissionDenied("You cannot reply to this comment.")
        comment = serializer.save(article=article, author=request.user)
        actor = request.user
        notified = set()
        if notify(recipient=article.author, actor=actor, kind="article_comment", message=f"@{actor.handle} commented on “{article.title[:80]}”", target_type="article", target_id=f"{article.author_id}/{article.slug}"):
            notified.add(article.author_id)
        if parent is not None and parent.author_id not in notified:
            if notify(recipient=parent.author, actor=actor, kind="comment_reply", message=f"@{actor.handle} replied to your comment", target_type="article", target_id=f"{article.author_id}/{article.slug}"):
                notified.add(parent.author_id)
        notify_mentions(actor=actor, text=comment.body, message=f"@{actor.handle} mentioned you in a comment", target_type="article", target_id=f"{article.author_id}/{article.slug}", can_view=lambda user: True, skip_ids=notified)
        return Response(ArticleCommentSerializer(comment, context={"request": request}).data, status=201)

    @action(detail=True, methods=["delete"], url_path=r"comments/(?P<comment_id>\d+)")
    def delete_comment(self, request, slug=None, comment_id=None):
        if not request.user.is_authenticated:
            raise NotAuthenticated()
        article = self.get_object()
        comment = article.comments.filter(pk=comment_id).first()
        if comment is None:
            raise Http404
        if not (comment.author_id == request.user.id or article.author_id == request.user.id or request.user.is_staff):
            raise PermissionDenied("Only the commenter or the article author can remove this comment.")
        comment.delete()
        return Response(status=204)

class ExternalBlogViewSet(SlugLookupMixin, viewsets.ReadOnlyModelViewSet):
    queryset = BlogArticle.objects.filter(status=BlogArticle.Status.PUBLISHED, author__is_active=True, author__is_discoverable=True).select_related("author")
    serializer_class = BlogArticleSerializer
    permission_classes = [permissions.AllowAny]
    lookup_field = "slug"
    search_fields = ["title", "excerpt", "body"]


class StudioBlogViewSet(viewsets.ModelViewSet):
    queryset = BlogProfile.objects.none()
    serializer_class = BlogProfileSerializer
    permission_classes = [permissions.IsAuthenticated]
    lookup_field = "slug"
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_queryset(self):
        return BlogProfile.objects.filter(owner=self.request.user).prefetch_related("articles")

    def perform_create(self, serializer):
        serializer.save(owner=self.request.user)

    def perform_destroy(self, instance):
        if instance.articles.exists():
            raise ValidationError({"detail": "Move or remove this blog's articles before deleting it."})
        if instance.cover:
            instance.cover.delete(save=False)
        instance.delete()


class PublicBlogView(generics.GenericAPIView):
    serializer_class = BlogProfileSerializer
    permission_classes = [permissions.AllowAny]
    authentication_classes = []

    def get(self, request, handle, slug=None):
        from django.contrib.auth import get_user_model
        owner = get_user_model().objects.filter(handle=handle, is_discoverable=True).first()
        if owner is None:
            return Response({"detail": "Not found."}, status=404)
        profiles = BlogProfile.objects.filter(owner=owner)
        profile = profiles.filter(slug=slug).first() if slug else profiles.order_by("-updated_at", "-pk").first()
        if profile is None:
            return Response({"detail": "Not found."}, status=404)
        articles = profile.articles.filter(status=BlogArticle.Status.PUBLISHED).order_by("-published_at", "-created_at")
        profile_data = self.get_serializer(profile).data
        return Response({
            **profile_data,
            "owner": {"handle": owner.handle, "display_name": owner.display_name, "avatar": owner.avatar.url if owner.avatar else None},
            "articles": BlogArticleSerializer(articles, many=True, context={"request": request}).data,
        })


class PublicBlogDirectoryView(generics.GenericAPIView):
    """Blogs (not articles) that have at least one published article, newest activity first."""
    permission_classes = [permissions.AllowAny]
    authentication_classes = []
    serializer_class = BlogProfileSerializer
    pagination_class = None

    def get(self, request):
        from django.db.models import Count, Max
        queryset = BlogProfile.objects.filter(
            owner__is_active=True, owner__is_discoverable=True,
            articles__status=BlogArticle.Status.PUBLISHED,
        ).annotate(
            article_count=Count("articles", filter=Q(articles__status=BlogArticle.Status.PUBLISHED), distinct=True),
            last_published=Max("articles__published_at", filter=Q(articles__status=BlogArticle.Status.PUBLISHED)),
        ).select_related("owner").order_by("-last_published", "-pk")
        query = request.query_params.get("q", "").strip()
        if query:
            queryset = queryset.filter(Q(title__icontains=query) | Q(description__icontains=query) | Q(owner__handle__icontains=query) | Q(owner__display_name__icontains=query))
        results = []
        for blog in queryset[:60]:
            latest = blog.articles.filter(status=BlogArticle.Status.PUBLISHED).order_by("-published_at", "-pk").first()
            owner = blog.owner
            results.append({
                "id": blog.pk, "slug": blog.slug, "title": blog.title, "description": blog.description, "accent": blog.accent,
                "cover": request.build_absolute_uri(blog.cover.url) if blog.cover else None,
                "owner": {"handle": owner.handle, "display_name": owner.display_name, "avatar": request.build_absolute_uri(owner.avatar.url) if owner.avatar else None},
                "article_count": blog.article_count,
                "latest_article": {"title": latest.title, "slug": latest.slug, "published_at": latest.published_at} if latest else None,
            })
        return Response({"results": results})


class BlogFeedView(generics.GenericAPIView):
    """RSS 2.0 feed of a blog's published articles. Public, unauthenticated, and only for discoverable owners."""
    permission_classes = [permissions.AllowAny]
    authentication_classes = []
    serializer_class = BlogProfileSerializer
    FEED_SIZE = 30

    def get(self, request, handle, slug=None):
        from django.conf import settings
        from django.contrib.auth import get_user_model
        from django.http import HttpResponse
        from django.utils.feedgenerator import Rss201rev2Feed

        owner = get_user_model().objects.filter(handle=handle, is_discoverable=True, is_active=True).first()
        if owner is None:
            raise Http404
        profiles = BlogProfile.objects.filter(owner=owner)
        profile = profiles.filter(slug=slug).first() if slug else profiles.order_by("-updated_at", "-pk").first()
        if profile is None:
            raise Http404
        site = settings.FRONTEND_URL.rstrip("/")
        blog_url = f"{site}/blogs/{owner.handle}/{profile.slug}"
        feed = Rss201rev2Feed(
            title=profile.title,
            link=blog_url,
            description=profile.description or f"Writing by @{owner.handle} on {settings.INSTANCE_NAME}",
            language="en",
            feed_url=request.build_absolute_uri(),
            author_name=owner.display_name or owner.handle,
        )
        articles = profile.articles.filter(status=BlogArticle.Status.PUBLISHED, published_at__isnull=False).order_by("-published_at", "-pk")[:self.FEED_SIZE]
        for article in articles:
            link = f"{blog_url}/{article.slug}"
            summary = article.excerpt or (article.body[:500] + ("…" if len(article.body) > 500 else ""))
            feed.add_item(
                title=article.title,
                link=link,
                unique_id=link,
                unique_id_is_permalink=True,
                description=summary,
                pubdate=article.published_at,
                updateddate=article.updated_at,
                author_name=owner.display_name or owner.handle,
                categories=[str(tag) for tag in (article.tags or []) if isinstance(tag, (str, int))][:10],
            )
        response = HttpResponse(content_type="application/rss+xml; charset=utf-8")
        feed.write(response, "utf-8")
        response["Cache-Control"] = "public, max-age=900"
        return response
