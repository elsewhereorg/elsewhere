from django.contrib import admin
from .models import BlogArticle, Moment, Post, PostBookmark, PostReaction

@admin.register(BlogArticle)
class BlogArticleAdmin(admin.ModelAdmin):
    list_display = ["title", "author", "status", "published_at"]
    list_filter = ["status"]
    search_fields = ["title", "body", "author__handle"]

admin.site.register([Post, Moment, PostBookmark, PostReaction])
