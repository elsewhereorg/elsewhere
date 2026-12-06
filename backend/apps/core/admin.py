from django.contrib import admin
from .models import AuditEvent, InstanceSettings

@admin.register(InstanceSettings)
class InstanceSettingsAdmin(admin.ModelAdmin):
    list_display = ["name", "external_api_enabled", "api_docs_public", "maintenance_mode", "updated_at"]
    def has_add_permission(self, request):
        return not InstanceSettings.objects.exists()
    def has_delete_permission(self, request, obj=None):
        return False

@admin.register(AuditEvent)
class AuditEventAdmin(admin.ModelAdmin):
    list_display = ["action", "actor", "target_type", "target_id", "created_at"]
    readonly_fields = [field.name for field in AuditEvent._meta.fields]
