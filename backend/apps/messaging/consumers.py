import json

from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncJsonWebsocketConsumer
from django.core.cache import cache
from django.utils import timezone

from .models import Conversation, Participant


class ConversationConsumer(AsyncJsonWebsocketConsumer):
    async def connect(self):
        self.user = self.scope.get("user")
        self.conversation_id = self.scope["url_route"]["kwargs"]["conversation_id"]
        if not self.user or not self.user.is_authenticated or not await self.is_participant():
            await self.close(code=4403)
            return
        self.group_name = f"conversation_{self.conversation_id}"
        await self.channel_layer.group_add(self.group_name, self.channel_name)
        await self.accept()
        first_connection = await self.increment_presence()
        if first_connection:
            await self.channel_layer.group_send(self.group_name, {"type": "presence.event", "user_id": self.user.pk, "online": True})
        for user_id in await database_sync_to_async(self._online_participants)():
            if user_id != self.user.pk:
                await self.send_json({"type": "presence", "user_id": user_id, "online": True})

    async def disconnect(self, close_code):
        if hasattr(self, "group_name"):
            await self.channel_layer.group_discard(self.group_name, self.channel_name)
            if self.user and self.user.is_authenticated:
                last_connection = await self.decrement_presence()
                if last_connection:
                    await self.channel_layer.group_send(self.group_name, {"type": "presence.event", "user_id": self.user.pk, "online": False})

    async def receive_json(self, content, **kwargs):
        event = content.get("type")
        if event == "typing":
            await self.channel_layer.group_send(self.group_name, {"type": "typing.event", "user_id": self.user.pk, "typing": bool(content.get("typing"))})
        elif event == "presence":
            await self.refresh_presence()

    async def message_event(self, event):
        await self.send_json({"type": "message", "message": event["message"]})

    async def typing_event(self, event):
        if event["user_id"] != self.user.pk:
            await self.send_json({"type": "typing", "user_id": event["user_id"], "typing": event["typing"]})

    async def presence_event(self, event):
        if event["user_id"] != self.user.pk:
            await self.send_json({"type": "presence", "user_id": event["user_id"], "online": event["online"]})

    @database_sync_to_async
    def is_participant(self):
        return Participant.objects.filter(conversation_id=self.conversation_id, user=self.user).exists()

    async def increment_presence(self):
        return await database_sync_to_async(self._increment_presence)()

    def _increment_presence(self):
        key = f"elsewhere:presence:{self.conversation_id}:{self.user.pk}:connections"
        cache.add(key, 0, timeout=120)
        previous = cache.incr(key)
        cache.set(f"elsewhere:presence:{self.conversation_id}:{self.user.pk}", timezone.now().isoformat(), timeout=120)
        return previous == 1

    def _online_participants(self):
        participant_ids = Participant.objects.filter(conversation_id=self.conversation_id).exclude(user_id=self.user.pk).values_list("user_id", flat=True)
        return [user_id for user_id in participant_ids if cache.get(f"elsewhere:presence:{self.conversation_id}:{user_id}")]

    async def decrement_presence(self):
        return await database_sync_to_async(self._decrement_presence)()

    def _decrement_presence(self):
        key = f"elsewhere:presence:{self.conversation_id}:{self.user.pk}:connections"
        try:
            remaining = cache.decr(key)
        except ValueError:
            remaining = 0
        if remaining <= 0:
            cache.delete(key)
            cache.delete(f"elsewhere:presence:{self.conversation_id}:{self.user.pk}")
            return True
        return False

    async def refresh_presence(self):
        await database_sync_to_async(cache.touch)(f"elsewhere:presence:{self.conversation_id}:{self.user.pk}", 120)
        await database_sync_to_async(cache.touch)(f"elsewhere:presence:{self.conversation_id}:{self.user.pk}:connections", 120)
