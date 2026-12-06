from django.contrib import admin
from django.contrib.auth.admin import UserAdmin
from .models import User

@admin.register(User)
class ElsewhereUserAdmin(UserAdmin):
    fieldsets = UserAdmin.fieldsets + (("Elsewhere profile", {"fields": ("handle", "display_name", "bio", "avatar", "website", "is_discoverable")}),)
    add_fieldsets = UserAdmin.add_fieldsets + (("Elsewhere profile", {"fields": ("email", "handle", "display_name")}),)
    list_display = ["email", "handle", "display_name", "is_staff", "is_active"]
    search_fields = ["email", "handle", "display_name"]
