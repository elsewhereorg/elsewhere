from django.db import migrations


def accept_discoverable_follows(apps, schema_editor):
    Follow = apps.get_model("federation", "Follow")
    Follow.objects.filter(following__is_discoverable=True).update(accepted=True)


class Migration(migrations.Migration):
    dependencies = [
        ("federation", "0003_alter_follow_accepted"),
        ("accounts", "0004_user_onboarding_completed"),
    ]

    operations = [
        migrations.RunPython(accept_discoverable_follows, migrations.RunPython.noop),
    ]
