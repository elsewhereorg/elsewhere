from django.db.models import F
from django.utils import timezone

try:
    from celery import shared_task
except ImportError:
    def shared_task(*decorator_args, **decorator_kwargs):
        def decorate(function):
            return function
        return decorate

@shared_task(name="apps.publishing.tasks.publish_due_articles")
def publish_due_articles():
    from .models import BlogArticle
    now = timezone.now()
    return BlogArticle.objects.filter(
        status=BlogArticle.Status.SCHEDULED,
        scheduled_at__lte=now,
    ).update(status=BlogArticle.Status.PUBLISHED, published_at=F("scheduled_at"), scheduled_at=None)
