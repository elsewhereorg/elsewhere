# Elsewhere

An independent corner of the internet for publishing, conversations, communities and personal sites. Elsewhere is designed to be self-hosted by individuals, communities, schools and organizations.

## Project layout

- `src/` — React + TypeScript frontend, Vite, Tailwind CSS 4 and React Router.
- `backend/apps/accounts/` — user accounts and profiles.
- `backend/apps/publishing/` — posts, moments and long-form blog articles.
- `backend/apps/communities/` — worlds, channels, threaded discussions, questions and answers.
- `backend/apps/messaging/` — private conversations, participants and messages.
- `backend/apps/moderation/` — user reports and moderation actions.
- `backend/apps/federation/` — follows, remote-instance records and the initial NodeInfo endpoint.
- `backend/apps/core/` — instance settings, audit events, health checks and external API access controls.
- `deploy/` — reverse-proxy configuration.

## Frontend development

```bash
npm install
npm run dev
```

The frontend includes separate Home, Moments, Messages, Worlds, Discussions, Answers, Blogs, Explore, Studio, profile, signup, account settings, email verification, password reset and `/admin` Control Center routes. Browser authentication keeps short-lived access tokens in memory and uses an HttpOnly refresh cookie with CSRF protection for session restoration, rotation and logout. Publishing forms create persistent posts, Moments, blog drafts/articles, questions, Worlds and World discussions. Messaging supports direct conversation creation, persistent messages, attachments and read receipts. Profiles expose follower counts and follow/unfollow actions. Posts preserve author-entered line breaks.

## Backend development

See [`backend/README.md`](backend/README.md) for Python setup, API routes, migrations and checks. Python 3.14 is available and supported by the selected Django 5.2 release.

```bash
uv venv --python 3.14 .venv
uv pip install --python .venv/bin/python -r backend/requirements.txt
cp backend/.env.example backend/.env
.venv/bin/python backend/manage.py migrate
.venv/bin/python backend/manage.py createsuperuser
.venv/bin/python backend/manage.py runserver 127.0.0.1:8000
```

SQLite is used for local development when `DATABASE_URL` and `DB_HOST` are unset. PostgreSQL is configured for deployment. Start Vite and Django in separate terminals; Vite proxies `/api/`, `/federation/` and Django static/admin paths to `127.0.0.1:8000`.

## Self-host with Docker Compose

```bash
cp .env.example .env
# Edit .env and set unique random POSTGRES_PASSWORD and DJANGO_SECRET_KEY values.
docker compose up --build -d
```

Open `http://localhost:5173`. The Django admin is at `/django-admin/`. Create the first administrator with:

```bash
docker compose exec backend python manage.py createsuperuser
```

Persistent PostgreSQL, Redis and local uploaded media are stored in named Docker volumes. Compose also runs an ASGI server, Celery worker and Celery Beat. Set `DJANGO_ALLOWED_HOSTS`, `FRONTEND_ORIGINS`, `INSTANCE_DOMAIN`, and a real HTTPS reverse proxy/domain before exposing an instance publicly. Optional S3-compatible storage is configured through `AWS_STORAGE_BUCKET_NAME`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_S3_REGION_NAME` and `S3_ENDPOINT_URL`. Use `backend/scripts/backup.sh` and `backend/scripts/restore.sh` for database and local media backups; S3 bucket versioning/snapshots must be configured with the storage provider.

## Current implementation boundary

Implemented and tested in this milestone: account registration and verification email, email verification, password reset, HttpOnly cookie-backed browser sessions with CSRF-protected refresh/logout and refresh-token rotation/revocation, session restoration, current-profile editing and discovery privacy controls, public profile lookup, persistent posts with likes/bookmarks and line-break rendering, Moment media uploads with size/type validation and default 24-hour expiry, blog draft/publish/edit flows, World creation and membership, discussion creation/replies, question creation/answers/acceptance, public/follower/private content visibility filtering, profile follow/unfollow and relationship counts, direct conversation creation, persistent messages, attachments, participant authorization and unread/read receipts, instance API settings, health endpoint, and the independent external API gate. Control Center API configuration now reads and saves the real instance settings for authenticated staff.

Still incomplete: block/mute workflows; post replies/reposts/polls/mentions and richer interaction types; media transcoding/virus scanning; World channel/role/event/announcement management UI; article comments and RSS; notification generation/delivery; full moderation queue, appeals and workflows; persistent Studio pages and custom feeds; complete administrative member/storage screens; ActivityPub interoperability and full protocol conformance; and production security, backup, monitoring and deployment review. The current ActivityPub support is a limited foundation; see `backend/README.md`. Email delivery and secure cookies require correct production SMTP/HTTPS configuration; local tests use in-memory email. Video calling and end-to-end encryption are not implemented. Do not infer completion from a route being present.

Run the focused backend tests against an isolated in-memory SQLite database (this does not modify the configured PostgreSQL database):

```bash
.venv/bin/python backend/manage.py test apps.accounts apps.core apps.publishing apps.messaging apps.communities --settings=config.test_settings --verbosity 2
```
