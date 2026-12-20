# S.W.O.R.D. deployment plan

The repository contains a mobile-first PWA shell, a Node/TypeScript API scaffold, provider OAuth adapters and a PostgreSQL Prisma schema.

## Important current status
This is not a live hosted service. The dashboard is a preview shell: Connect controls do not initiate OAuth yet. The API account route uses a server admin key and no secure browser session layer is implemented. Publishing deliberately returns 501 pending complete provider media workflows and compliance UX. Do not treat this as production-ready.

## Phone access
After HTTPS deployment, open the site in iPhone Safari → Share → Add to Home Screen. Desktop uses the same URL. The PWA shell can cache its interface; account operations require the live backend.

## Ownership-first hosting
Use a VPS you rent/control with Docker Compose, PostgreSQL and Caddy for HTTPS. This avoids AI-builder credit quotas but is not free or unlimited; hosting, domain and provider quotas still apply. GitHub stores source code, it does not run the OAuth backend.

## Secrets
Generate on the server, never in chat or Git:
- TOKEN_ENCRYPTION_KEY: openssl rand -hex 32
- OAUTH_STATE_SECRET: openssl rand -hex 32
- SWORD_ADMIN_API_KEY: openssl rand -hex 32

Meta, TikTok and Google issue their own OAuth client credentials. Store them only in server environment/secret manager.

## Required before production
1. Verify current provider scopes/endpoints against developer consoles.
2. Add secure browser authentication, CSRF protection and server-side sessions.
3. Add token refresh, disconnect/revoke, audit and data deletion.
4. Implement and test provider publishing workflows, media validation and required creator/privacy UX.
5. Configure backups, monitoring, dependency scanning and restore tests.
