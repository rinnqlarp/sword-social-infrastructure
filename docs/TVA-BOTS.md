# TVA Discord bot identities

Each bot is a separate Discord application and uses its own bot token. The S.W.O.R.D. service remains the shared social-platform integration backend; it is not the all-purpose Discord identity.

| Bot | Render environment variable | Responsibility |
|---|---|---|
| ULTRON | `ULTRON_BOT_TOKEN` | Existing upload intake, upload queue and social-account workflow |
| J.A.R.V.I.S. | `JARVIS_BOT_TOKEN` | TVA oversight, server setup and coordination |
| D.U.M.-E. | `DUME_BOT_TOKEN` | Editing workflow identity; rendering commands are a later implementation stage |
| E.D.I.T.H. | `EDITH_BOT_TOKEN` | Footage and visual-asset analysis identity; analysis pipeline is not yet enabled |
| U. | `U_BOT_TOKEN` | File transfer and storage identity; transfer pipeline is not yet enabled |

## Discord application setup

Create one application per bot in the Discord Developer Portal. For each application, add a Bot user, copy its token once, and invite it to the TVA server with the permissions it needs. Store each token only in the matching Render environment variable. Never commit tokens to GitHub or share them in chat.

ULTRON needs Guilds, Guild Messages and Message Content intents, plus access to the designated upload channel and permission to send messages, embed links and attach files.

J.A.R.V.I.S. needs the Guilds intent and Manage Channels permission to run `/tva-setup`. The command is administrator-only.

D.U.M.-E., E.D.I.T.H. and U. currently expose identity/status commands only. Their actual media-processing and file-transfer workflows are not implemented by these identity stubs.

## Migration

The runtime accepts the legacy `DISCORD_BOT_TOKEN` as a temporary fallback for ULTRON so the current uploader is not disconnected before the new Render secret is configured. Once `ULTRON_BOT_TOKEN` is set and verified, remove the legacy secret.

The old uploader no longer registers `/tva-setup`; that command belongs to J.A.R.V.I.S. The setup command creates simple `command`, `uploads`, `production` and `archives` categories and does not delete messages or roles.
