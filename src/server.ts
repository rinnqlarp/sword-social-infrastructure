import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import helmet from "@fastify/helmet";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import {randomBytes} from "node:crypto";
import {mkdir} from "node:fs/promises";
import {join,basename,extname} from "node:path";
import {startDiscordIngest} from "./integrations/discord.js";
import {startDumeBot} from "./integrations/dume.js";
import {startJarvisBot} from "./integrations/jarvis.js";
import {startEdithBot} from "./integrations/edith.js";
import {startUBot} from "./integrations/u.js";
import {startDumeBot} from "./integrations/dume.js";
import {config} from "./config.js";
import {prisma} from "./db.js";
import {encryptSecret,decryptSecret,randomState,sha256,safeEqual} from "./security/crypto.js";
import {metaAdapter} from "./providers/meta.js";
import {tiktokAdapter} from "./providers/tiktok.js";
import {youtubeAdapter} from "./providers/youtube.js";
import type {ProviderName,ProviderAdapter} from "./providers/types.js";
const app=Fastify({logger:true,bodyLimit:2*1024*1024});
const here=dirname(fileURLToPath(import.meta.url));
await app.register(fastifyStatic,{root:resolve(here,"../web"),prefix:"/"});
await app.register(helmet,{contentSecurityPolicy:{directives:{defaultSrc:["'self'"],scriptSrc:["'self'"],styleSrc:["'self'","https://fonts.googleapis.com"],fontSrc:["'self'","https://fonts.gstatic.com"],imgSrc:["'self'","data:"],objectSrc:["'none'"],baseUri:["'self'"],frameAncestors:["'none'"]}}});await app.register(cors,{origin:false});await app.register(rateLimit,{max:60,timeWindow:"1 minute"});
const adapters:Record<ProviderName,ProviderAdapter>={meta:metaAdapter,tiktok:tiktokAdapter,youtube:youtubeAdapter};
const enumMap={meta:"META",tiktok:"TIKTOK",youtube:"YOUTUBE"} as const;
const requireAdmin=async(req:import("fastify").FastifyRequest,reply:import("fastify").FastifyReply)=>{const auth=req.headers.authorization??"";if(!safeEqual(auth,`Bearer ${config.SWORD_ADMIN_API_KEY}`))return reply.code(401).send({error:"Unauthorized"});};
app.get("/health",async()=>({service:"S.W.O.R.D.",status:"ok"}));
app.get<{Params:{provider:string}}>("/oauth/:provider/start",async(req,reply)=>{const provider=req.params.provider as ProviderName;if(!(provider in adapters))return reply.code(404).send({error:"Unsupported provider"});const state=randomState();const verifier=provider==="tiktok"?randomBytes(32).toString("base64url"):undefined;await prisma.oAuthState.create({data:{stateHash:sha256(state),provider:enumMap[provider],verifier:verifier?encryptSecret(verifier):null,expiresAt:new Date(Date.now()+600000)}});reply.header("Set-Cookie",`sword_oauth_state=${state}; HttpOnly; SameSite=Lax; Path=/oauth; Max-Age=600`);try{return reply.redirect(adapters[provider].authorizationUrl(state,verifier));}catch(e){await prisma.oAuthState.deleteMany({where:{stateHash:sha256(state)}});return reply.code(503).send({error:e instanceof Error?e.message:"OAuth configuration error"});}});
app.get<{Params:{provider:string};Querystring:{code?:string;state?:string;error?:string}}>("/oauth/:provider/callback",async(req,reply)=>{const provider=req.params.provider as ProviderName;if(!(provider in adapters))return reply.code(404).send({error:"Unsupported provider"});if(req.query.error)return reply.code(400).send({error:"Provider authorization was declined"});if(!req.query.code||!req.query.state)return reply.code(400).send({error:"Missing OAuth code or state"});const cookieState=(req.headers.cookie??"").split(";").map(v=>v.trim()).find(v=>v.startsWith("sword_oauth_state="))?.slice("sword_oauth_state=".length);const stateMatches=!!cookieState&&safeEqual(cookieState,req.query.state);const record=await prisma.oAuthState.findUnique({where:{stateHash:sha256(req.query.state)}});reply.header("Set-Cookie","sword_oauth_state=; HttpOnly; SameSite=Lax; Path=/oauth; Max-Age=0");if(!stateMatches||!record||record.provider!==enumMap[provider]||record.expiresAt<new Date())return reply.code(400).send({error:"Invalid, expired or mismatched OAuth state"});await prisma.oAuthState.delete({where:{id:record.id}});try{const tokens=await adapters[provider].exchangeCode(req.query.code,record.verifier?decryptSecret(record.verifier):undefined);const identity=await adapters[provider].fetchIdentity(tokens);const expires=tokens.expiresIn?new Date(Date.now()+tokens.expiresIn*1000):null;await prisma.socialAccount.upsert({where:{provider_providerUserId:{provider:enumMap[provider],providerUserId:identity.providerUserId}},create:{provider:enumMap[provider],providerUserId:identity.providerUserId,username:identity.username,displayName:identity.displayName,encryptedAccessToken:encryptSecret(tokens.accessToken),encryptedRefreshToken:tokens.refreshToken?encryptSecret(tokens.refreshToken):null,tokenExpiresAt:expires,scopes:JSON.stringify(tokens.scopes)},update:{username:identity.username,displayName:identity.displayName,encryptedAccessToken:encryptSecret(tokens.accessToken),encryptedRefreshToken:tokens.refreshToken?encryptSecret(tokens.refreshToken):undefined,tokenExpiresAt:expires,scopes:JSON.stringify(tokens.scopes)}});await prisma.auditEvent.create({data:{action:"oauth.connect",provider:enumMap[provider],outcome:"success",detail:JSON.stringify({providerUserId:identity.providerUserId,scopes:tokens.scopes})}});return reply.redirect("/?connected="+provider);}catch(e){await prisma.auditEvent.create({data:{action:"oauth.connect",provider:enumMap[provider],outcome:"failed",detail:JSON.stringify({message:e instanceof Error?e.message:"Unknown error"})}});req.log.error(e);return reply.code(502).send({error:"Provider connection failed"});}});
app.get("/api/accounts",async()=>({accounts:await prisma.socialAccount.findMany({select:{id:true,provider:true,username:true,displayName:true,tokenExpiresAt:true,scopes:true,createdAt:true,updatedAt:true}})}));
app.get("/api/health",async()=>({status:"online",mode:config.NODE_ENV==="production"?"cloud":"local"}));
app.get("/api/jobs",async()=>({jobs:await prisma.publishingJob.findMany({orderBy:{createdAt:"desc"},take:50,select:{id:true,source:true,originalFileName:true,fileSize:true,status:true,targetPlatforms:true,error:true,createdAt:true}})}));
app.get("/api/integrations/status",async()=>{
 const accounts=await prisma.socialAccount.findMany({select:{provider:true,scopes:true,tokenExpiresAt:true}});
 const readiness=(provider:string,requiredScopes:string[],configured:boolean)=>{
  const account=accounts.find((item:any)=>item.provider===provider);
  const granted=account?JSON.parse(account.scopes||"[]") as string[]:[];
  const missingScopes=requiredScopes.filter(scope=>!granted.includes(scope));
  const tokenValid=!!account&&(!account.tokenExpiresAt||account.tokenExpiresAt>new Date());
  return {configured,connected:!!account&&tokenValid,tokenValid,missingScopes,grantedScopes:granted,requiredScopes};
 };
 return {mode:config.NODE_ENV==="production"?"cloud":"local",checkedAt:new Date().toISOString(),sources:{discord:{configured:!!(config.DISCORD_BOT_TOKEN&&config.DISCORD_INGEST_CHANNEL_ID)},googleDrive:{enabled:config.GOOGLE_DRIVE_ENABLED,configured:!!(config.GOOGLE_DRIVE_CLIENT_ID&&config.GOOGLE_DRIVE_CLIENT_SECRET&&config.GOOGLE_DRIVE_REFRESH_TOKEN&&config.GOOGLE_DRIVE_FOLDER_ID)}},providers:{
 meta:readiness("META",["instagram_business_basic","instagram_business_content_publish"],!!(config.META_CLIENT_ID&&config.META_CLIENT_SECRET&&config.META_REDIRECT_URI&&config.META_GRAPH_VERSION)),
 tiktok:readiness("TIKTOK",["user.info.basic","video.publish","video.upload"],!!(config.TIKTOK_CLIENT_KEY&&config.TIKTOK_CLIENT_SECRET&&config.TIKTOK_REDIRECT_URI)),
 youtube:readiness("YOUTUBE",["https://www.googleapis.com/auth/youtube.upload"],!!(config.GOOGLE_CLIENT_ID&&config.GOOGLE_CLIENT_SECRET&&config.GOOGLE_REDIRECT_URI))
 }};
});
app.get("/accounts",{preHandler:requireAdmin},async()=>({accounts:await prisma.socialAccount.findMany({select:{id:true,provider:true,providerUserId:true,username:true,displayName:true,tokenExpiresAt:true,scopes:true,createdAt:true,updatedAt:true}})}));
app.post<{Params:{provider:string}}>("/publish/:provider",{preHandler:requireAdmin},async(req,reply)=>{if(!(req.params.provider in adapters))return reply.code(404).send({error:"Unsupported provider"});return reply.code(501).send({error:"Publishing disabled until provider-specific media workflows and compliance tests are complete"});});
app.addHook("onClose",async()=>{await prisma.$disconnect();});await mkdir(config.STORAGE_DIR,{recursive:true});
await startDiscordIngest({prisma,storageDir:config.STORAGE_DIR,botToken:config.ULTRON_BOT_TOKEN??config.DISCORD_BOT_TOKEN,channelId:config.DISCORD_INGEST_CHANNEL_ID,maxBytes:config.MAX_UPLOAD_BYTES,logger:app.log,composioApiKey:config.COMPOSIO_API_KEY,appBaseUrl:config.APP_BASE_URL});
await startJarvisBot({botToken:config.JARVIS_BOT_TOKEN,logger:app.log});
await startDumeBot({botToken:config.DUME_BOT_TOKEN,logger:app.log});
await startEdithBot({botToken:config.EDITH_BOT_TOKEN,logger:app.log});
await startUBot({botToken:config.U_BOT_TOKEN,logger:app.log});
await startDumeBot({botToken:config.DUME_BOT_TOKEN,logger:app.log});
await app.listen({host:config.HOST,port:config.PORT});