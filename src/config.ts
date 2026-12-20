import { z } from "zod";
const schema=z.object({
 NODE_ENV:z.enum(["development","test","production"]).default("development"),
 PORT:z.coerce.number().int().positive().default(8080), APP_BASE_URL:z.string().url(),
 TOKEN_ENCRYPTION_KEY:z.string().regex(/^[a-fA-F0-9]{64}$/),
 OAUTH_STATE_SECRET:z.string().min(32), SWORD_ADMIN_API_KEY:z.string().min(32),
 META_CLIENT_ID:z.string().optional(),META_CLIENT_SECRET:z.string().optional(),META_REDIRECT_URI:z.string().url().optional(),
 META_AUTHORIZATION_URL:z.string().url().default("https://www.instagram.com/oauth/authorize"),
 META_TOKEN_URL:z.string().url().default("https://api.instagram.com/oauth/access_token"),
 META_API_BASE_URL:z.string().url().default("https://graph.instagram.com"),META_GRAPH_VERSION:z.string().regex(/^v\d+\.\d+$/).optional(),
 META_SCOPES:z.string().default("instagram_business_basic,instagram_business_content_publishing,instagram_business_manage_comments"),
 TIKTOK_CLIENT_KEY:z.string().optional(),TIKTOK_CLIENT_SECRET:z.string().optional(),TIKTOK_REDIRECT_URI:z.string().url().optional(),
 TIKTOK_SCOPES:z.string().default("user.info.basic,video.list,video.publish"),
 GOOGLE_CLIENT_ID:z.string().optional(),GOOGLE_CLIENT_SECRET:z.string().optional(),GOOGLE_REDIRECT_URI:z.string().url().optional(),
 GOOGLE_SCOPES:z.string().default("https://www.googleapis.com/auth/youtube.upload")
});
export const config=schema.parse(process.env);