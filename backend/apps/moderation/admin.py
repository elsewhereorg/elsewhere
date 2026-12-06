from django.contrib import admin
from .models import ModerationAction, Report, ReportAppeal, UserRelation

@admin.register(Report)
class ReportAdmin(admin.ModelAdmin):
    list_display = ["id", "target_type", "reason", "status", "reporter", "created_at"]
    list_filter = ["status", "reason", "target_type"]
    search_fields = ["target_id", "details", "reporter__handle"]

admin.site.register(ModerationAction)

@admin.register(ReportAppeal)
class ReportAppealAdmin(admin.ModelAdmin):
    list_display = ["id", "report", "appellant", "status", "reviewer", "created_at"]
    list_filter = ["status", "created_at"]
    search_fields = ["statement", "report__target_id", "appellant__handle"]

@admin.register(UserRelation)
class UserRelationAdmin(admin.ModelAdmin):
    list_display = ["owner", "target", "kind", "created_at"]
    list_filter = ["kind", "created_at"]
    search_fields = ["owner__handle", "target__handle"]
