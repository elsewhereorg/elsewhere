import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("federation", "0001_initial"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]
    operations = [
        migrations.CreateModel(
            name="Activity",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("activity_id", models.URLField(max_length=500, unique=True)),
                ("activity_type", models.CharField(max_length=80)),
                ("actor_uri", models.URLField(max_length=500)),
                ("payload", models.JSONField()),
                ("direction", models.CharField(choices=[("in", "Inbound"), ("out", "Outbound")], max_length=8)),
                ("received_at", models.DateTimeField(auto_now_add=True)),
            ],
            options={"ordering": ["-received_at"]},
        ),
        migrations.CreateModel(
            name="Delivery",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("inbox_url", models.URLField(max_length=500)),
                ("attempts", models.PositiveIntegerField(default=0)),
                ("next_attempt_at", models.DateTimeField(blank=True, null=True)),
                ("delivered_at", models.DateTimeField(blank=True, null=True)),
                ("last_error", models.CharField(blank=True, max_length=500)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("activity", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="deliveries", to="federation.activity")),
            ],
        ),
        migrations.CreateModel(
            name="RemoteFollow",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("actor_uri", models.URLField(max_length=500)),
                ("follow_activity_id", models.URLField(max_length=500, unique=True)),
                ("accepted", models.BooleanField(default=False)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("target", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="remote_followers", to=settings.AUTH_USER_MODEL)),
            ],
        ),
        migrations.AddConstraint(
            model_name="delivery",
            constraint=models.UniqueConstraint(fields=("activity", "inbox_url"), name="unique_activity_inbox_delivery"),
        ),
        migrations.AddIndex(
            model_name="delivery",
            index=models.Index(fields=["delivered_at", "next_attempt_at"], name="federation__deliver_f28c11_idx"),
        ),
        migrations.AddConstraint(
            model_name="remotefollow",
            constraint=models.UniqueConstraint(fields=("actor_uri", "target"), name="unique_remote_follow_target"),
        ),
    ]
