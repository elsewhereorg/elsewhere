from django.contrib import admin
from .models import Activity, Delivery, Follow, RemoteFollow, RemoteInstance

admin.site.register([RemoteInstance, Follow, RemoteFollow, Activity, Delivery])
