# Elsewhere backend

Django 5.2 + Django REST Framework service. The backend is deliberately modular; each domain owns its models, serializers, views and admin configuration.

## Runtime

Use Python 3.14 or 3.13. Python 3.15 is not currently a supported Django 5.2 runtime. Install the complete `backend/requirements.txt`; the ASGI server, Redis channel layer, Celery worker and S3 storage backend are part of the runtime.

```bash
cd ~/projs/elsewhere
uv venv --python 3.14 .venv
uv pip install --python .venv/bin/python -r backend/requirements.txt
cp backend/.env.example backend/.env
.venv/bin/python backend/manage.py migrate
.venv/bin/python backend/manage.py createsuperuser
.venv/bin/python backend/manage.py runserver 127.0.0.1:8000
```

Without `DATABASE_URL`, local development uses SQLite. Set `DATABASE_URL` to PostgreSQL for a production-like deployment. Do not use the example secret key outside local development.

## API

- `GET /api/v1/health/`
- `POST /api/v1/auth/register/` (creates account and sends email verification)
- `GET /api/v1/auth/csrf/`, `POST /api/v1/auth/token/`, `POST /api/v1/auth/token/refresh/`, `POST /api/v1/auth/logout/`
- `POST /api/v1/auth/verify-email/`, `POST /api/v1/auth/password-reset/`, `POST /api/v1/auth/password-reset/confirm/`
- `GET /api/v1/auth/me/`
- `/api/v1/posts/`, `/moments/`, `/blogs/`
- `/api/v1/worlds/`, `/channels/`, `/discussions/`, `/questions/`
- `/api/v1/conversations/`, `/messages/`, `/reports/`, `/profiles/`
- `/api/v1/follows/` and post `like`, `bookmark`, `unbookmark` actions
- conversation `mark-read` action for unread/read receipts
- `/api/v1/instance/settings/` (staff only)
- `/api/v1/oauth/applications/` and `/api/v1/oauth/token/` (staff registration; client credentials)
- `/api/v1/control-center/` (staff operational APIs; route integration is owned by the root URL config)
- `/api/v1/external/` (separately switchable read-only API)
- `/federation/nodeinfo/2.0/` (NodeInfo metadata endpoint)
- `/federation/.well-known/webfinger`, `/federation/users/<handle>/`, inbox and outbox (ActivityPub subset)
- `/django-admin/`

Browser authentication keeps the 15-minute access token in frontend memory. The 14-day refresh token is only sent as a Secure (when configured), HttpOnly, SameSite=Lax cookie scoped to `/api/v1/auth/`; refresh rotates and blacklists the previous token. Refresh and logout require a CSRF token from `/api/v1/auth/csrf/`. Password reset blacklists all outstanding refresh sessions. Password validation is enabled for registration and reset.

OAuth client tokens use the `client_credentials` grant. Send `grant_type`, `client_id`, and `client_secret` to `POST /api/v1/oauth/token/`; other grant types and extra parameters are rejected. Application redirect URIs are validated as unique absolute HTTPS URLs, but are not part of the client-credentials exchange. Each issued client token is limited to read-only `/api/v1/external/` routes and each application has its own hourly request limit.

Signup email verification is disabled by default. Instance administrators can enable it in Control Center → Verification; when enabled, new accounts must verify their email before signing in. Password-reset requests are reviewed in the same Verification panel and when a request is approved, a one-time reset link (valid for 24 hours) is produced and an in-app notification is created for signed-in sessions. Email is optional: with `PASSWORD_RESET_EMAIL_ENABLED=true` the link is emailed to the address on the account; by default no SMTP server is needed and the approving administrator sees the link once in the Control Center and passes it to the owner. The link is never returned to the browser that filed the request, because that requester is anonymous and could be someone who only knows the victim's email address. Production deployments that enable email must configure `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_HOST_USER`, `EMAIL_HOST_PASSWORD`, TLS/SSL, `DEFAULT_FROM_EMAIL`, and the public `FRONTEND_URL`. `AUTH_REFRESH_COOKIE_SECURE` must remain true behind HTTPS. Moment uploads currently allow JPEG, PNG, GIF, WebP, MP4, WebM and QuickTime; images are limited to 15 MB and videos to 100 MB. Message attachments allow JPEG, PNG, WebP, PDF and plain text up to 20 MB. Configure production object storage, malware scanning and media processing before accepting untrusted public uploads at scale.

The external API switch only gates `/api/v1/external/`. First-party `/api/v1/` endpoints, staff administration, and `/federation/` remain separate. API documentation visibility is independently controlled. This is the intended separation for the instance owner's API setting.

## Real-time messaging and background work

The ASGI application serves `/ws/conversations/<id>/`. A signed socket ticket is issued by `POST /api/v1/conversations/<id>/websocket-ticket/`; it is valid for 60 seconds and is bound to the authenticated participant and conversation. Connect with the returned `ticket` query parameter. A non-participant cannot mint a ticket or join the socket. Events include persisted `message` fanout, `typing` and per-conversation `presence`. Clients should send `{ "type": "presence" }` periodically to refresh the short presence lease. Set `REDIS_URL` to enable Redis-backed channel layers and cache; without it, local development uses in-memory channel/cache backends and Celery eager execution. Compose sets Redis automatically. Celery workers run federation delivery and due-blog tasks; Celery Beat schedules both retry/publish checks.

## Object storage and backups

Set `AWS_STORAGE_BUCKET_NAME`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_S3_REGION_NAME`, and optionally `S3_ENDPOINT_URL` to use an S3-compatible bucket (including MinIO). Leave the bucket unset to use local `backend/media/` storage. Keep the bucket private; uploaded file URLs use signed access where supported. Redis, PostgreSQL, local media and object storage each need independent retention and backup policies.

With Compose running, `backend/scripts/backup.sh [backup-directory]` writes a PostgreSQL custom-format dump and a media archive. Restore both with `CONFIRM_RESTORE=YES backend/scripts/restore.sh database.dump media.tar.gz`; restore replaces the current database and media contents. For S3, enable bucket versioning or take provider-side snapshots separately. Test restores against a disposable instance before relying on them.

## OAuth applications

Staff can register clients only while `third_party_registration_enabled` is enabled in instance settings. The client secret is shown once and stored as a password hash. The current client-credentials grant issues a distinct signed `oc_` client principal; it does not impersonate the registering user. Only the `read` scope is available, and these tokens are limited to safe-method requests under `/api/v1/external/`. Per-client request limits use each application's `rate_limit_per_hour` setting.

## Federation boundary

The current federation code is a foundation, not a standards-complete ActivityPub server. It exposes WebFinger, Person actors, a local Follow/Undo outbox subset, signed inbox validation against manually stored remote public keys, idempotent activity storage, and a narrow inbound `Follow`, `Undo`, and `Create` subset. Outbound delivery jobs are signed, pinned to a resolved public IP, refuse redirects, and retry with backoff. Remote key discovery, outbound Accept responses, remote-account following and delivery fanout, full Follow relationship semantics, object persistence/rendering, pagination, shared inboxes, HTTP signature interoperability across implementations, and comprehensive federation conformance tests remain incomplete. Configure a matching RSA private/public key pair with `ACTIVITYPUB_PRIVATE_KEY` and `ACTIVITYPUB_PUBLIC_KEY`; do not enable federation on a public instance until key rotation, interoperability and abuse controls have been reviewed.

## Checks

```bash
.venv/bin/python backend/manage.py check
.venv/bin/python backend/manage.py test
.venv/bin/python backend/manage.py makemigrations --check --dry-run
```

Federation currently has a limited ActivityPub foundation; see the federation boundary above. Full protocol interoperability and production deployment hardening remain follow-up work.
