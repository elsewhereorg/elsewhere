from django.core.management.base import BaseCommand
from apps.publishing.tasks import publish_due_articles

class Command(BaseCommand):
    help = "Publish blog articles whose scheduled time has arrived."
    def handle(self, *args, **options):
        count = publish_due_articles()
        self.stdout.write(self.style.SUCCESS(f"Published {count} scheduled article(s)."))
