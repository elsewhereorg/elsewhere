from drf_spectacular.extensions import OpenApiAuthenticationExtension


class OAuthClientAuthenticationScheme(OpenApiAuthenticationExtension):
    target_class = "apps.oauth2.authentication.OAuthClientAuthentication"
    name = "OAuthClientBearer"

    def get_security_definition(self, auto_schema):
        return {"type": "http", "scheme": "bearer", "bearerFormat": "OAuth client token"}
