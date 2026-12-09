from django.conf import settings
from django.contrib.auth import authenticate, get_user_model
from django.contrib.auth.tokens import default_token_generator
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.core.mail import send_mail
from django.middleware.csrf import get_token
from django.utils.encoding import force_bytes
from django.utils.http import urlsafe_base64_decode, urlsafe_base64_encode
from django.utils.decorators import method_decorator
from django.utils import timezone
from django.db import transaction
import hashlib
import logging
from .tokens import email_verification_token
import secrets
from datetime import timedelta
from django.shortcuts import get_object_or_404
from django.views.decorators.csrf import csrf_protect, ensure_csrf_cookie
from rest_framework import generics, permissions, status, viewsets
from rest_framework.response import Response
from rest_framework.decorators import action
from rest_framework.throttling import AnonRateThrottle
from rest_framework.views import APIView
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.token_blacklist.models import OutstandingToken
from rest_framework_simplejwt.tokens import RefreshToken
from drf_spectacular.utils import extend_schema

from .serializers import (AccessTokenSerializer, BrowserLoginSerializer, CSRFSerializer,
    CurrentUserSerializer, EmptySerializer, PasswordResetConfirmSerializer, PasswordResetRequestSerializer,
    PasswordResetStatusSerializer, VerificationDecisionSerializer, VerificationRequestListSerializer, PublicProfileSerializer,
    RegisterSerializer, UserSerializer, VerifyEmailSerializer)

User = get_user_model()
REFRESH_COOKIE = "elsewhere_refresh"


def _cookie_options():
    return {
        "httponly": True,
        "secure": settings.AUTH_REFRESH_COOKIE_SECURE,
        "samesite": "Lax",
        "path": "/api/v1/auth/",
        "max_age": int(settings.SIMPLE_JWT["REFRESH_TOKEN_LIFETIME"].total_seconds()),
    }


def _set_refresh_cookie(response, token):
    response.set_cookie(REFRESH_COOKIE, str(token), **_cookie_options())
    return response


def _clear_refresh_cookie(response):
    response.delete_cookie(REFRESH_COOKIE, path="/api/v1/auth/", samesite="Lax")
    return response


def _frontend_url(path):
    return f"{settings.FRONTEND_URL.rstrip('/')}/{path.lstrip('/')}"


def _send_account_email(user, subject, body):
    send_mail(subject, body, settings.DEFAULT_FROM_EMAIL, [user.email], fail_silently=False)


logger = logging.getLogger(__name__)
# How long an administrator's approval of a password reset stays usable.
RESET_APPROVAL_WINDOW = timedelta(hours=24)


def _password_reset_link(user):
    uid = urlsafe_base64_encode(force_bytes(user.pk))
    return _frontend_url(f"reset-password?uid={uid}&token={default_token_generator.make_token(user)}")


def _send_password_reset_email(user, link):
    """Mail the reset link to the address on the account.

    The person who filed the request is anonymous, so the credential is never handed back to them:
    it goes to the account's email (when the instance has email) or to the approving administrator.
    """
    body = (
        "An administrator approved a password reset request for your Elsewhere account.\n\n"
        f"Choose a new password here (the link works for 24 hours, once):\n{link}\n\n"
        "If you did not ask for this, you can ignore this email; your password has not changed."
    )
    try:
        _send_account_email(user, "Reset your Elsewhere password", body)
    except Exception:
        logger.exception("Could not send the password reset email for user %s", user.pk)
        return False
    return True


class AuthThrottle(AnonRateThrottle):
    scope = "auth"

class PasswordResetStatusThrottle(AnonRateThrottle):
    scope = "password_reset_status"


class RegisterView(generics.CreateAPIView):
    serializer_class = RegisterSerializer
    permission_classes = [permissions.AllowAny]
    throttle_classes = [AuthThrottle]

    def perform_create(self, serializer):
        from apps.core.models import InstanceSettings
        require_verification = InstanceSettings.current().require_email_verification
        user = serializer.save(email_verified=not require_verification)
        if require_verification:
            uid = urlsafe_base64_encode(force_bytes(user.pk))
            token = email_verification_token.make_token(user)
            link = _frontend_url(f"verify-email?uid={uid}&token={token}")
            _send_account_email(user, "Verify your Elsewhere email", f"Welcome to Elsewhere. Verify your email address:\n\n{link}\n\nIf you did not create this account, you can ignore this message.")

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        self.perform_create(serializer)
        from apps.core.models import InstanceSettings
        required = InstanceSettings.current().require_email_verification
        return Response({"detail": "Account created.", "email_verification_required": required}, status=status.HTTP_201_CREATED)


class ProfileViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = User.objects.filter(is_discoverable=True)
    serializer_class = PublicProfileSerializer
    lookup_field = "handle"
    search_fields = ["handle", "display_name", "bio"]

    def get_queryset(self):
        queryset = User.objects.filter(is_discoverable=True)
        if self.request.user.is_authenticated:
            from apps.moderation.models import UserRelation
            blocked_by_me = UserRelation.objects.filter(owner=self.request.user, kind=UserRelation.Kind.BLOCK).values_list("target_id", flat=True)
            blocked_me = UserRelation.objects.filter(target=self.request.user, kind=UserRelation.Kind.BLOCK).values_list("owner_id", flat=True)
            muted_by_me = UserRelation.objects.filter(owner=self.request.user, kind=UserRelation.Kind.MUTE).values_list("target_id", flat=True)
            queryset = queryset.exclude(pk__in=blocked_me)
            # Profiles I blocked or muted stay reachable by handle so Unblock/Unmute works; they are only hidden from lists.
            if self.action == "list":
                queryset = queryset.exclude(pk__in=blocked_by_me).exclude(pk__in=muted_by_me)
        return queryset

    @action(detail=True, methods=["get"], url_path="page")
    def page(self, request, handle=None):
        from django.utils import timezone
        from apps.core.models import StudioSite
        from apps.core.serializers import PublicStudioSiteSerializer
        owner = self.get_object()
        site = StudioSite.objects.filter(owner=owner, visibility="public").first()
        if site is None:
            site = StudioSite(
                owner=owner,
                title=owner.display_name or f"@{owner.handle}",
                about=owner.bio,
                accent="graphite",
                sections=["about", "writing", "posts", "moments"] + (["links"] if owner.website else []),
                links=[{"label": "Website", "url": owner.website}] if owner.website else [],
                visibility="public",
                updated_at=timezone.now(),
            )
        serializer = PublicStudioSiteSerializer(site, context=self.get_serializer_context())
        return Response(serializer.data)


class MeView(APIView):
    serializer_class = CurrentUserSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        return Response(CurrentUserSerializer(request.user).data)

    def patch(self, request):
        serializer = CurrentUserSerializer(request.user, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(CurrentUserSerializer(request.user).data)


class OnboardingCompleteView(APIView):
    serializer_class = CurrentUserSerializer
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        request.user.onboarding_completed = True
        request.user.save(update_fields=["onboarding_completed"])
        return Response(CurrentUserSerializer(request.user).data)


class CSRFView(APIView):
    serializer_class = CSRFSerializer
    permission_classes = [permissions.AllowAny]

    @method_decorator(ensure_csrf_cookie)
    @extend_schema(responses={200: CSRFSerializer})
    def get(self, request):
        return Response({"csrfToken": get_token(request)})


@method_decorator(csrf_protect, name="dispatch")
class BrowserTokenView(APIView):
    serializer_class = BrowserLoginSerializer
    permission_classes = [permissions.AllowAny]
    throttle_classes = [AuthThrottle]

    @extend_schema(responses={200: AccessTokenSerializer})
    def post(self, request):
        serializer = BrowserLoginSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        email = serializer.validated_data["email"]
        password = serializer.validated_data["password"]
        match = User.objects.filter(email__iexact=email.strip()).order_by("pk").first()
        user = authenticate(request, username=match.email, password=password) if match else None
        if not user:
            return Response({"detail": "Invalid email or password."}, status=status.HTTP_401_UNAUTHORIZED)
        from apps.core.models import InstanceSettings
        if InstanceSettings.current().require_email_verification and not user.email_verified:
            return Response({"detail": "Verify your email address before signing in."}, status=status.HTTP_403_FORBIDDEN)
        existing_refresh = request.COOKIES.get(REFRESH_COOKIE)
        if existing_refresh:
            try:
                RefreshToken(existing_refresh).blacklist()
            except TokenError:
                pass
        refresh = RefreshToken.for_user(user)
        response = Response({"access": str(refresh.access_token)})
        return _set_refresh_cookie(response, refresh)


@method_decorator(csrf_protect, name="dispatch")
class BrowserRefreshView(APIView):
    serializer_class = EmptySerializer
    permission_classes = [permissions.AllowAny]

    @extend_schema(responses={200: AccessTokenSerializer, 204: None})
    def post(self, request):
        raw_token = request.COOKIES.get(REFRESH_COOKIE)
        if not raw_token:
            return Response(status=status.HTTP_204_NO_CONTENT)
        try:
            old_refresh = RefreshToken(raw_token)
            user = User.objects.get(pk=old_refresh["user_id"], is_active=True)
            from apps.core.models import InstanceSettings
            if InstanceSettings.current().require_email_verification and not user.email_verified:
                raise TokenError("Email verification required")
            old_refresh.blacklist()
            refresh = RefreshToken.for_user(user)
            response = Response({"access": str(refresh.access_token)})
            return _set_refresh_cookie(response, refresh)
        except (TokenError, User.DoesNotExist, KeyError):
            response = Response({"detail": "Session expired. Sign in again."}, status=status.HTTP_401_UNAUTHORIZED)
            return _clear_refresh_cookie(response)


@method_decorator(csrf_protect, name="dispatch")
class BrowserLogoutView(APIView):
    serializer_class = EmptySerializer
    permission_classes = [permissions.AllowAny]

    @extend_schema(responses={204: None})
    def post(self, request):
        raw_token = request.COOKIES.get(REFRESH_COOKIE)
        if raw_token:
            try:
                RefreshToken(raw_token).blacklist()
            except TokenError:
                pass
        return _clear_refresh_cookie(Response(status=status.HTTP_204_NO_CONTENT))


class VerifyEmailView(APIView):
    serializer_class = VerifyEmailSerializer
    permission_classes = [permissions.AllowAny]
    throttle_classes = [AuthThrottle]

    def post(self, request):
        serializer = VerifyEmailSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            user_id = urlsafe_base64_decode(serializer.validated_data["uid"]).decode()
            user = User.objects.get(pk=user_id)
        except (ValueError, TypeError, User.DoesNotExist):
            return Response({"detail": "This verification link is invalid or expired."}, status=status.HTTP_400_BAD_REQUEST)
        if not email_verification_token.check_token(user, serializer.validated_data["token"]):
            return Response({"detail": "This verification link is invalid or expired."}, status=status.HTTP_400_BAD_REQUEST)
        if not user.email_verified:
            user.email_verified = True
            user.save(update_fields=["email_verified"])
        return Response({"detail": "Email address verified."})


class PasswordResetRequestView(APIView):
    serializer_class = PasswordResetRequestSerializer
    permission_classes = [permissions.AllowAny]
    throttle_classes = [AuthThrottle]

    def post(self, request):
        serializer = PasswordResetRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        email = serializer.validated_data["email"].strip()
        request_token = secrets.token_urlsafe(32)
        token_hash = hashlib.sha256(request_token.encode()).hexdigest()
        user = User.objects.filter(email__iexact=email, is_active=True).order_by("pk").first()
        if user:
            from .models import PasswordResetRequest
            reset_request, _ = PasswordResetRequest.objects.get_or_create(user=user, status=PasswordResetRequest.Status.PENDING, defaults={"delivery_token_hash": token_hash})
            # An existing pending request keeps its original delivery token. Rotating it
            # here would let anyone who knows the email take over the approval link.
        return Response({"detail": "If an account exists, your password reset request has been sent to the administrators. If they approve it, you will receive a one-time reset link from them or by email.", "request_token": request_token})


class PasswordResetStatusView(APIView):
    serializer_class = PasswordResetStatusSerializer
    permission_classes = [permissions.AllowAny]
    throttle_classes = [PasswordResetStatusThrottle]

    def post(self, request):
        from .models import PasswordResetRequest
        serializer = PasswordResetStatusSerializer(data=request.data)
        if not serializer.is_valid():
            return Response({"status": "pending"})
        request_token = serializer.validated_data["request_token"]
        token_hash = hashlib.sha256(request_token.encode()).hexdigest()
        reset_request = PasswordResetRequest.objects.select_related("user").filter(delivery_token_hash=token_hash).first()
        if reset_request is None or reset_request.status == PasswordResetRequest.Status.PENDING:
            return Response({"status": "pending"})
        if reset_request.status == PasswordResetRequest.Status.REJECTED:
            return Response({"status": "rejected"})
        if reset_request.status == PasswordResetRequest.Status.COMPLETED:
            return Response({"status": "completed"})
        if not reset_request.reviewed_at or reset_request.reviewed_at < timezone.now() - RESET_APPROVAL_WINDOW:
            return Response({"status": "expired"})
        # Approved. The link goes to the account's email address, never back to whoever is polling this endpoint.
        return Response({"status": "approved"})


class PasswordResetDeliveryView(APIView):
    serializer_class = EmptySerializer
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request, pk):
        from .models import PasswordResetRequest
        reset_request = get_object_or_404(PasswordResetRequest, pk=pk, user=request.user, status=PasswordResetRequest.Status.APPROVED)
        if not reset_request.reviewed_at or reset_request.reviewed_at < timezone.now() - timedelta(hours=24):
            return Response({"detail": "This approval has expired. Submit a new request."}, status=status.HTTP_410_GONE)
        uid = urlsafe_base64_encode(force_bytes(request.user.pk))
        token = default_token_generator.make_token(request.user)
        return Response({"uid": uid, "token": token})


class ControlCenterVerificationListView(APIView):
    permission_classes = [permissions.IsAdminUser]
    serializer_class = VerificationRequestListSerializer

    def get(self, request):
        from .models import PasswordResetRequest
        items = PasswordResetRequest.objects.filter(status=PasswordResetRequest.Status.PENDING).select_related("user")
        return Response({"results": [{"id": item.pk, "handle": item.user.handle, "display_name": item.user.display_name, "email": item.user.email, "created_at": item.created_at} for item in items]})

class ControlCenterVerificationReviewView(APIView):
    permission_classes = [permissions.IsAdminUser]
    serializer_class = VerificationDecisionSerializer

    def post(self, request, pk):
        from .models import PasswordResetRequest
        from apps.core.models import Notification
        serializer = VerificationDecisionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        decision = serializer.validated_data["decision"]
        with transaction.atomic():
            item = get_object_or_404(PasswordResetRequest.objects.select_for_update(), pk=pk, status=PasswordResetRequest.Status.PENDING)
            if decision == "approve":
                # Approval hands out control of the account, so nobody approves their own request, and
                # only a superuser may approve a reset for a staff or superuser account.
                target = item.user
                if target.pk == request.user.pk or ((target.is_staff or target.is_superuser) and not request.user.is_superuser):
                    return Response({"detail": "You cannot approve a password reset for this account."}, status=status.HTTP_403_FORBIDDEN)
            item.status = PasswordResetRequest.Status.APPROVED if decision == "approve" else PasswordResetRequest.Status.REJECTED
            item.reviewed_by = request.user
            item.reviewed_at = timezone.now()
            item.save(update_fields=["status", "reviewed_by", "reviewed_at"])
            message = "Your password reset request was approved. Open this notification to choose a new password." if decision == "approve" else "Your password reset request was declined. Contact the instance administrators if you still need help."
            target_type = "password_reset_approved" if decision == "approve" else "password_reset_rejected"
            Notification.objects.create(recipient=item.user, actor=request.user, kind="password_reset", message=message, target_type=target_type, target_id=str(item.pk))
        result = {"id": item.pk, "status": item.status}
        if item.status == PasswordResetRequest.Status.APPROVED:
            link = _password_reset_link(item.user)
            logger.info("Password reset %s for user %s approved by user %s", item.pk, item.user_id, request.user.pk)
            emailed = settings.PASSWORD_RESET_EMAIL_ENABLED and _send_password_reset_email(item.user, link)
            result["email_sent"] = bool(emailed)
            if not emailed:
                # No email on this instance (or it failed): the reviewing administrator passes the link on.
                result["reset_link"] = link
        return Response(result)


class PasswordResetConfirmView(APIView):
    serializer_class = PasswordResetConfirmSerializer
    permission_classes = [permissions.AllowAny]
    throttle_classes = [AuthThrottle]

    def post(self, request):
        serializer = PasswordResetConfirmSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            user_id = urlsafe_base64_decode(serializer.validated_data["uid"]).decode()
            user = User.objects.get(pk=user_id, is_active=True)
        except (ValueError, TypeError, User.DoesNotExist):
            return Response({"detail": "This reset link is invalid or expired."}, status=status.HTTP_400_BAD_REQUEST)
        if not default_token_generator.check_token(user, serializer.validated_data["token"]):
            return Response({"detail": "This reset link is invalid or expired."}, status=status.HTTP_400_BAD_REQUEST)
        from .models import PasswordResetRequest
        approved = PasswordResetRequest.objects.filter(user=user, status=PasswordResetRequest.Status.APPROVED, reviewed_at__gte=timezone.now() - RESET_APPROVAL_WINDOW)
        if not approved.exists():
            return Response({"detail": "This reset link is invalid or expired."}, status=status.HTTP_400_BAD_REQUEST)
        from rest_framework import serializers
        password = serializer.validated_data["password"]
        try:
            validate_password(password, user)
        except ValidationError as error:
            raise serializers.ValidationError({"password": list(error.messages)}) from error
        user.set_password(password)
        user.save(update_fields=["password"])
        from .models import PasswordResetRequest
        PasswordResetRequest.objects.filter(user=user, status=PasswordResetRequest.Status.APPROVED).update(status=PasswordResetRequest.Status.COMPLETED)
        for outstanding in OutstandingToken.objects.filter(user=user):
            try:
                RefreshToken(outstanding.token).blacklist()
            except TokenError:
                continue
        return Response({"detail": "Password updated. You can now sign in."})
