# S.W.O.R.D. — Social Web Operations & Routing Division

S.W.O.R.D. is moving to a cloud-hosted, always-on publishing pipeline. Discord is the first media intake source; Google Drive is reserved as an optional second source.

## Current implementation status

- Discord bot intake: implemented behind environment configuration. It watches one configured channel, accepts MP4/MOV/M4V/WEBM attachments, downloads them to persistent storage, and creates an idempotent publishing-queue record.
- Publishing queue API: implemented at `GET /api/jobs`.
- Google Drive: configuration slots reserved; the Drive watcher and OAuth connection are not implemented yet.
- Social OAuth: existing account authorisation and encrypted token storage remain in place, but production callback URLs and token refresh need to be configured/verified.
- Social publishing: **not implemented yet**. The existing publish endpoint remains disabled until platform-specific upload flows and permissions are verified. A queued file is not a published post.

## Discord setup

1. Create a Discord application and bot in the Discord Developer Portal.
2. Enable the Message Content Intent for the bot.
3. Invite it to your server with View Channels, Read Message History and Send Messages permissions.
4. Set `DISCORD_BOT_TOKEN` and `DISCORD_INGEST_CHANNEL_ID` in the cloud service environment.
5. Upload a video attachment in that channel. The bot replies when it has safely added the file to the queue.

The bot only processes messages in the configured channel. It ignores bot messages and rejects non-video attachments and files above `MAX_UPLOAD_BYTES`.

## Cloud deployment

A Render Blueprint is included in `render.yaml`. It provisions a persistent disk for the SQLite database and uploaded media. Create the service from this repository, then set the secret environment variables in the Render dashboard. Render's paid persistent-disk hosting is not free; pricing depends on the selected plan and disk. Keep all secrets in the host's environment settings, never in Git.

Set `APP_BASE_URL` to the deployed HTTPS service URL. Register the matching OAuth callback URLs in each provider developer console:
- `https://YOUR-SWORD-DOMAIN/oauth/meta/callback`
- `https://YOUR-SWORD-DOMAIN/oauth/tiktok/callback`
- `https://YOUR-SWORD-DOMAIN/oauth/youtube/callback`

## Google Drive (optional next intake)

The configuration placeholders are reserved for a dedicated Drive OAuth connection and folder ID. The Drive watcher is not active until its OAuth and change-detection implementation is added. Discord remains the first supported source.

## Important limitations

A working Discord intake proves only that S.W.O.R.D. can receive and queue media. It does not grant permission to publish on Instagram, TikTok or YouTube. Those platform APIs have separate account eligibility, app review, scopes and upload requirements. Do not treat a queued item as published.
