# S.W.O.R.D. — Social Web Operations & Routing Division

Independent social distribution backend for Instagram (Meta), TikTok and YouTube.

## Status
This is a secure integration scaffold, not a connected production service. No provider credentials are included. Provider-issued client IDs/secrets and OAuth approval are required before account connections or publishing can work.

## Stack
- Node.js 22 + TypeScript + Fastify
- PostgreSQL + Prisma
- AES-256-GCM token encryption
- OAuth state/PKCE support
- Provider adapters kept separate

## Local setup
1. Copy .env.example to .env.
2. Generate secrets: openssl rand -hex 32 for TOKEN_ENCRYPTION_KEY and OAUTH_STATE_SECRET; generate SWORD_ADMIN_API_KEY separately.
3. Create a PostgreSQL database and set DATABASE_URL.
4. npm install
5. npm run db:generate
6. npm run db:migrate
7. npm run dev

Never commit .env, OAuth client secrets, access tokens or refresh tokens.

## OAuth callback URLs
- Meta: https://YOUR_HOST/oauth/meta/callback
- TikTok: https://YOUR_HOST/oauth/tiktok/callback
- YouTube: https://YOUR_HOST/oauth/youtube/callback

## Provider setup
### Meta / Instagram
Create a Meta developer app and add Instagram API with Instagram Login. Professional account eligibility and Meta review/advanced access may apply. Confirm permissions in the current Meta dashboard before requesting review.

### TikTok
Create a TikTok developer app, add Login Kit and Content Posting API, configure redirect URI, and request scopes such as user.info.basic, video.list, video.publish and/or video.upload. Direct Post is subject to TikTok audit; unaudited direct posts are private-only.

### YouTube
Create a Google Cloud project, enable YouTube Data API v3, configure OAuth consent and a Web OAuth client. Request youtube.upload for uploads.

## API
- GET /health
- GET /oauth/:provider/start
- GET /oauth/:provider/callback
- GET /accounts — requires admin bearer key
- POST /publish/:provider — deliberately returns 501 until provider-specific publishing workflows are implemented and tested.

## Safety
Tokens are encrypted at rest. OAuth state is one-time and expires after 10 minutes. No endpoint exposes token values. Do not deploy publicly until HTTPS, persistent database, backups, rate limits, monitoring and secret management are configured.

## Official documentation
- https://developers.facebook.com/docs/instagram-platform/
- https://developers.tiktok.com/doc/content-posting-api-get-started
- https://developers.google.com/youtube/v3/guides/uploading_a_video
- https://developers.google.com/identity/protocols/oauth2/web-server
