from django.apps import AppConfig

class OAuth2Config(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.oauth2"

    def ready(self):
        from . import schemas  # noqa: F401
