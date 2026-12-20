# S.W.O.R.D. — Social Web Operations & Routing Division

A locally run social operations console with official OAuth integrations for Instagram (Meta), TikTok and YouTube.

## Local requirements
- Node.js 22+
- npm
- A developer app/client for each provider you want to connect (provider-issued client ID/key and secret)

## Start locally
1. Copy `.env.example` to `.env`.
2. Generate secrets in a terminal: `openssl rand -hex 32` for `TOKEN_ENCRYPTION_KEY`, `OAUTH_STATE_SECRET` and `SWORD_ADMIN_API_KEY` (use a different value for each).
3. Add provider credentials to `.env`. Leave integrations blank until you have registered developer apps.
4. Run `npm install`.
5. Run `npm run db:generate` then `npm run db:migrate`.
6. Run `npm run dev`.
7. Open `http://127.0.0.1:8080`.

The app binds only to loopback (127.0.0.1), uses a local SQLite database, and stores provider tokens encrypted with AES-256-GCM. OAuth state is random, hashed at rest, one-time and expires after 10 minutes. TikTok uses PKCE for its desktop redirect flow. Token values are never returned to the dashboard.

## Callback URLs to register
- Instagram / Meta: `http://localhost:8080/oauth/meta/callback`
- TikTok Desktop Login Kit: `http://localhost:8080/oauth/tiktok/callback` (TikTok desktop redirect must be registered as a localhost/loopback URI with port and PKCE enabled).
- Google / YouTube: `http://localhost:8080/oauth/youtube/callback`

Provider consoles may impose app-mode, test-user, business-account, review or redirect-URI restrictions. Only request scopes enabled for your app. TikTok publishing scopes require approval; YouTube upload requires an approved Google OAuth client; Instagram requires an eligible professional account and the appropriate Instagram API product/permissions.

## OAuth setup
- Meta: create a Meta developer app, add Instagram API with Instagram Login, configure the redirect URI and required permissions. Meta issues the client ID and secret.
- TikTok: create a TikTok developer app, add Login Kit and register the desktop redirect URI. TikTok issues the client key and secret. Request only approved scopes; unaudited Direct Post restrictions apply.
- YouTube: create a Google Cloud project, enable YouTube Data API v3, configure OAuth consent and a Web application OAuth client with the localhost redirect URI. Google issues the client ID and secret.

## Security boundaries
- Never put provider secrets or tokens in Git, browser JavaScript, screenshots or chat.
- Keep `.env` private; it is ignored by Git.
- Localhost OAuth only. No public hosting is configured.
- Account listing returns metadata only, never tokens.
- Disconnect/revoke, refresh-token rotation and publishing endpoints are not yet implemented; publishing is intentionally disabled until platform-specific workflows and tests exist.

## Official docs
- Meta Instagram API: https://developers.facebook.com/docs/instagram-platform/
- TikTok Login Kit desktop: https://developers.tiktok.com/docs/en/login-kit-desktop
- TikTok token exchange: https://developers.tiktok.com/docs/en/oauth-get-a-user-access-token
- Google OAuth web server: https://developers.google.com/identity/protocols/oauth2/web-server
- YouTube Data API auth: https://developers.google.com/youtube/data/guides/authentication
