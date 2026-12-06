import os
from celery import Celery

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
app = Celery("elsewhere")
app.config_from_object("django.conf:settings", namespace="CELERY")
app.autodiscover_tasks()
app.conf.beat_schedule = {
    "publish-due-blog-articles-every-minute": {
        "task": "apps.publishing.tasks.publish_due_articles",
        "schedule": 60.0,
    },
    "retry-federation-deliveries-every-minute": {
        "task": "apps.federation.tasks.retry_due_deliveries",
        "schedule": 60.0,
    },
}
