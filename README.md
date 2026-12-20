# S.W.O.R.D. — Social Web Operations & Routing Division

S.W.O.R.D. is designed to run on **your own computer**. No rented/cloud server or subscription is needed. It does require a small local Node.js backend while in use: this receives OAuth callbacks and securely stores provider tokens. It binds only to `127.0.0.1` and is not publicly accessible.

## Simplest Windows setup

1. Install Node.js 22 LTS from https://nodejs.org/ (one-time).
2. Download this repository as a ZIP and extract it.
3. Run `setup.ps1` from PowerShell: `powershell -ExecutionPolicy Bypass -File .\setup.ps1`.
4. Open http://127.0.0.1:8080 and keep the terminal window open.

The script creates a private `.env`, generates encryption keys, installs dependencies and creates the local SQLite database. Your .env and database are not committed to Git.

## Connect each social account once

A normal personal login is not enough to authorise a third-party app. Each platform requires a developer app/client first. Create each app once, register the exact local callback below, then paste its client ID/key and secret into the matching fields in `.env`. Restart S.W.O.R.D. and tap **Login & connect**. You sign in on the provider's own website and approve access. Tokens are saved encrypted on your computer.

| Platform | Developer console | Callback URL |
|---|---|---|
| Instagram / Meta | https://developers.facebook.com/apps/ | `http://localhost:8080/oauth/meta/callback` |
| TikTok | https://developers.tiktok.com/ | `http://localhost:8080/oauth/tiktok/callback` |
| YouTube / Google | https://console.cloud.google.com/apis/credentials | `http://localhost:8080/oauth/youtube/callback` |

Credentials in `.env`:
- Meta: `META_CLIENT_ID`, `META_CLIENT_SECRET`, `META_GRAPH_VERSION`
- TikTok: `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`
- Google: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`

Keep generated security values unchanged. Never commit or share secrets. Platform approval, scopes, account eligibility and test-user restrictions are controlled by the providers. Instagram requires an eligible professional account; TikTok publishing scopes require approval; Google OAuth consent settings can restrict test accounts.

## What the local backend does

- Receives OAuth redirects and callbacks on this computer.
- Stores access/refresh tokens encrypted in local SQLite.
- Uses short-lived one-time OAuth state.
- Displays connected account metadata without exposing tokens.

**Current limits:** OAuth authorisation and local token storage are implemented, but token refresh, disconnect/revoke, posting, analytics, inbox and scheduling are not yet implemented. A successful login does not mean those workflows are ready.

## Server: do I need one?

No cloud server. The local Node.js process is still technically a server, but it runs privately on your PC and costs £0. It must stay open while using S.W.O.R.D. and automations stop when the PC is off. A cloud server would keep scheduled jobs running 24/7 and allow remote access, but adds hosting cost and security/maintenance. For your local-first setup, don't rent one.

Official docs: https://developers.facebook.com/docs/instagram-platform/ · https://developers.tiktok.com/doc/login-kit-overview/ · https://developers.google.com/identity/protocols/oauth2 · https://developers.google.com/youtube/v3
