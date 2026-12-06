from django.utils import timezone
from django.db.models import Q
from rest_framework import permissions, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from .models import ModerationAction, Report, ReportAppeal, UserRelation
from .serializers import ReportSerializer, ReportAppealSerializer, UserRelationSerializer

class IsStaff(permissions.BasePermission):
    def has_permission(self, request, view):
        return bool(request.user and request.user.is_authenticated and request.user.is_staff)

class ReportViewSet(viewsets.ModelViewSet):
    serializer_class = ReportSerializer
    permission_classes = [permissions.IsAuthenticated]
    http_method_names = ["get", "post", "patch", "head", "options"]
    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):
            return Report.objects.none()
        qs = Report.objects.select_related("reporter", "assigned_to").prefetch_related("appeals", "actions")
        return qs if self.request.user.is_staff else qs.filter(reporter=self.request.user)
    def get_permissions(self):
        if self.action in {"partial_update", "update", "review", "assign"}:
            return [IsStaff()]
        return [permissions.IsAuthenticated()]
    def perform_create(self, serializer):
        serializer.save(reporter=self.request.user)
    def update(self, request, *args, **kwargs):
        raise PermissionDenied("Use the moderation review action to update a report.")
    def partial_update(self, request, *args, **kwargs):
        raise PermissionDenied("Use the moderation review action to update a report.")
    @action(detail=True, methods=["post"], permission_classes=[IsStaff])
    def assign(self, request, pk=None):
        report = self.get_object()
        user_id = request.data.get("assigned_to")
        from django.contrib.auth import get_user_model
        User = get_user_model()
        assignee = User.objects.filter(pk=user_id, is_staff=True).first() if user_id else None
        if user_id and assignee is None:
            raise ValidationError({"assigned_to": "Choose an active staff account."})
        report.assigned_to = assignee
        report.save(update_fields=["assigned_to", "updated_at"])
        return Response(self.get_serializer(report).data)
    @action(detail=True, methods=["post"], permission_classes=[IsStaff])
    def review(self, request, pk=None):
        report = self.get_object()
        next_status = request.data.get("status")
        notes = str(request.data.get("notes", ""))[:3000]
        if next_status not in {Report.Status.REVIEWING, Report.Status.RESOLVED, Report.Status.DISMISSED}:
            raise ValidationError({"status": "Choose reviewing, resolved, or dismissed."})
        previous = report.status
        report.status = next_status
        report.resolved_at = timezone.now() if next_status in {Report.Status.RESOLVED, Report.Status.DISMISSED} else None
        report.save(update_fields=["status", "resolved_at", "updated_at"])
        ModerationAction.objects.create(report=report, moderator=request.user, action=f"report:{previous}->{next_status}", notes=notes)
        if next_status in {Report.Status.RESOLVED, Report.Status.DISMISSED} and report.target_type in {"profile", "user"}:
            from django.contrib.auth import get_user_model
            from apps.core.models import Notification
            target = get_user_model().objects.filter(pk=report.target_id).first()
            if target and target.pk != report.reporter_id:
                Notification.objects.create(recipient=target, actor=request.user, kind="moderation", message="A report concerning your account was reviewed. You can appeal this decision.", target_type="report", target_id=str(report.pk))
        return Response(self.get_serializer(report).data)

class UserRelationViewSet(viewsets.ModelViewSet):
    serializer_class = UserRelationSerializer
    permission_classes = [permissions.IsAuthenticated]
    http_method_names = ["get", "post", "delete", "head", "options"]
    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):
            return UserRelation.objects.none()
        qs = UserRelation.objects.filter(owner=self.request.user).select_related("target")
        kind = self.request.query_params.get("kind")
        return qs.filter(kind=kind) if kind in UserRelation.Kind.values else qs
    def perform_create(self, serializer):
        relation = serializer.save(owner=self.request.user)
        if relation.kind == UserRelation.Kind.BLOCK:
            from apps.federation.models import Follow
            Follow.objects.filter(
                Q(follower=relation.owner, following=relation.target)
                | Q(follower=relation.target, following=relation.owner)
            ).delete()

class ReportAppealViewSet(viewsets.ModelViewSet):
    serializer_class = ReportAppealSerializer
    permission_classes = [permissions.IsAuthenticated]
    http_method_names = ["get", "post", "head", "options"]
    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):
            return ReportAppeal.objects.none()
        qs = ReportAppeal.objects.select_related("report", "appellant", "reviewer")
        return qs if self.request.user.is_staff else qs.filter(appellant=self.request.user)
    def perform_create(self, serializer):
        report = serializer.validated_data["report"]
        is_reporter = report.reporter_id == self.request.user.id
        is_target_user = report.target_type in {"profile", "user"} and report.target_id == str(self.request.user.pk)
        if not (is_reporter or is_target_user) or report.status not in {Report.Status.RESOLVED, Report.Status.DISMISSED}:
            raise PermissionDenied("You can appeal only a closed report you filed or one concerning your account.")
        if ReportAppeal.objects.filter(report=report, appellant=self.request.user).exists():
            raise ValidationError({"report": "You have already appealed this report."})
        serializer.save(appellant=self.request.user)
    @action(detail=True, methods=["post"], permission_classes=[IsStaff])
    def review(self, request, pk=None):
        appeal = self.get_object()
        decision = request.data.get("status")
        if decision not in {ReportAppeal.Status.ACCEPTED, ReportAppeal.Status.REJECTED}:
            raise ValidationError({"status": "Choose accepted or rejected."})
        appeal.status = decision
        appeal.reviewer = request.user
        appeal.review_notes = str(request.data.get("notes", ""))[:3000]
        appeal.reviewed_at = timezone.now()
        appeal.save(update_fields=["status", "reviewer", "review_notes", "reviewed_at"])
        if decision == ReportAppeal.Status.ACCEPTED:
            appeal.report.status = Report.Status.REVIEWING
            appeal.report.resolved_at = None
            appeal.report.save(update_fields=["status", "resolved_at", "updated_at"])
        return Response(self.get_serializer(appeal).data)
