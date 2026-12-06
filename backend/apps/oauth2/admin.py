from django.contrib import admin
from .models import OAuthApplication


@admin.register(OAuthApplication)
class OAuthApplicationAdmin(admin.ModelAdmin):
    list_display = ["name", "client_id", "owner", "is_active", "rate_limit_per_hour", "created_at", "last_used_at"]
    readonly_fields = ["client_id", "client_secret_hash", "created_at", "last_used_at"]
