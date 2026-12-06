from django.contrib import admin
from .models import Answer, Channel, Discussion, DiscussionReply, Membership, Question, World

admin.site.register([World, Membership, Channel, Discussion, DiscussionReply, Question, Answer])
