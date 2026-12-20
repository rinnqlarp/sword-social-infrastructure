import {Client,GatewayIntentBits,Partials} from "discord.js";
import {createWriteStream} from "node:fs";
import {mkdir,rename,unlink} from "node:fs/promises";
import {join,basename,extname} from "node:path";
import {pipeline} from "node:stream/promises";
import {Readable} from "node:stream";
import {randomUUID} from "node:crypto";

const VIDEO_EXTENSIONS=new Set([".mp4",".mov",".m4v",".webm"]);
type IngestArgs={prisma:any;storageDir:string;botToken?:string;channelId?:string;maxBytes:number;logger:any};
export async function startDiscordIngest(args:IngestArgs){
 if(!args.botToken||!args.channelId){args.logger.info("Discord intake disabled: bot token or channel ID not configured");return;}
 const client=new Client({intents:[GatewayIntentBits.Guilds,GatewayIntentBits.GuildMessages,GatewayIntentBits.MessageContent],partials:[Partials.Channel]});
 client.on("messageCreate",async message=>{
  if(message.author.bot||message.channelId!==args.channelId)return;
  args.logger.info({channelId:message.channelId,messageId:message.id,attachmentCount:message.attachments.size},"Discord upload-channel message received");
  if(message.attachments.size===0){args.logger.info({messageId:message.id},"Discord message had no attachments");return;}
  for(const attachment of message.attachments.values()){
   args.logger.info({messageId:message.id,fileName:attachment.name,fileSize:attachment.size,contentType:attachment.contentType},"Discord attachment detected");
   const original=basename(attachment.name||"upload.mp4");
   const ext=extname(original).toLowerCase();
   if(!VIDEO_EXTENSIONS.has(ext)){await message.reply("S.W.O.R.D. intake accepts MP4, MOV, M4V or WEBM video files only.");continue;}
   if(attachment.size>args.maxBytes){await message.reply("That video is larger than the configured S.W.O.R.D. upload limit.");continue;}
   const storedFileName=randomUUID()+ext;
   const finalPath=join(args.storageDir,storedFileName);
   const tempPath=finalPath+".part";
   try{
    const exists=await args.prisma.publishingJob.findUnique({where:{sourceMessageId:message.id}});
    if(exists){args.logger.info({messageId:message.id},"Discord message already queued; skipping duplicate");continue;}
    await mkdir(args.storageDir,{recursive:true});
    const response=await fetch(attachment.url);
    if(!response.ok||!response.body)throw new Error("Could not download Discord attachment");
    await pipeline(Readable.fromWeb(response.body as any),createWriteStream(tempPath,{flags:"wx"}));
    await rename(tempPath,finalPath);
    await args.prisma.publishingJob.create({data:{source:"discord",sourceMessageId:message.id,sourceChannelId:message.channelId,originalFileName:original,storedFileName,mimeType:attachment.contentType||"application/octet-stream",fileSize:attachment.size,status:"queued"}});
    await message.reply("S.W.O.R.D. received **"+original+"** and added it to the publishing queue. It has not been published yet.");
   }catch(error){
    await unlink(tempPath).catch(()=>{});
    args.logger.error(error,"Discord media intake failed");
    await message.reply("S.W.O.R.D. couldn't ingest that file. Check the dashboard activity log and try again.");
   }
  }
 });
 client.once("ready",()=>args.logger.info({bot:client.user?.tag,channelId:args.channelId},"Discord intake connected"));
 await client.login(args.botToken);
}
