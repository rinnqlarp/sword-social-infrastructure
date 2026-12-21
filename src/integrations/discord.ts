import {Client,GatewayIntentBits,Partials,REST,Routes,SlashCommandBuilder,EmbedBuilder} from "discord.js";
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
 client.once("ready",async()=>{
  args.logger.info({bot:client.user?.tag,channelId:args.channelId},"Discord intake connected");
  try{
   const commands=[
    new SlashCommandBuilder().setName("queue").setDescription("Show the latest videos received by S.W.O.R.D."),
    new SlashCommandBuilder().setName("sword-status").setDescription("Check S.W.O.R.D. intake and queue status"),
    new SlashCommandBuilder().setName("sword-help").setDescription("Show S.W.O.R.D. commands and upload instructions")
   ].map(x=>x.toJSON());
   const rest=new REST({version:"10"}).setToken(args.botToken!);
   await rest.put(Routes.applicationCommands(client.user!.id),{body:commands});
   args.logger.info("S.W.O.R.D. Discord slash commands registered");
  }catch(error){args.logger.error(error,"Could not register S.W.O.R.D. slash commands");}
 });
 client.on("interactionCreate",async interaction=>{
  if(!interaction.isChatInputCommand())return;
  try{
   if(interaction.commandName==="sword-help"){
    await interaction.reply({ephemeral:true,embeds:[new EmbedBuilder().setColor(0x39d98a).setTitle("S.W.O.R.D. command centre").setDescription("Upload MP4, MOV, M4V or WEBM videos directly into the configured upload channel. S.W.O.R.D. will save them to the publishing queue.").addFields({name:"/queue",value:"Show your latest received videos."},{name:"/sword-status",value:"Check intake and queue status."},{name:"Important",value:"Uploads are queued only. Social publishing and scheduling are not enabled yet."})]});
    return;
   }
   if(interaction.commandName==="sword-status"){
    const count=await args.prisma.publishingJob.count();
    const queued=await args.prisma.publishingJob.count({where:{status:"queued"}});
    await interaction.reply({ephemeral:true,embeds:[new EmbedBuilder().setColor(0x39d98a).setTitle("S.W.O.R.D. status").addFields({name:"Discord intake",value:"Connected",inline:true},{name:"Total videos",value:String(count),inline:true},{name:"Awaiting publishing",value:String(queued),inline:true}).setFooter({text:"Publishing is not enabled yet."})]});
    return;
   }
   if(interaction.commandName==="queue"){
    const jobs=await args.prisma.publishingJob.findMany({orderBy:{createdAt:"desc"},take:10,select:{originalFileName:true,fileSize:true,status:true,createdAt:true}});
    const description=jobs.length?jobs.map((j:any,i:number)=>"**"+(i+1)+". "+j.originalFileName+"** · "+j.status+" · "+(j.fileSize/1048576).toFixed(1)+" MB · <t:"+Math.floor(new Date(j.createdAt).getTime()/1000)+":R>").join("\\n"):"No videos have been queued yet. Upload a video into this channel.";
    await interaction.reply({ephemeral:true,embeds:[new EmbedBuilder().setColor(0x39d98a).setTitle("S.W.O.R.D. publishing queue").setDescription(description).setFooter({text:"Received videos are queued, not published."})]});
   }
  }catch(error){args.logger.error(error,"S.W.O.R.D. command failed");if(interaction.isRepliable())await interaction.reply({content:"S.W.O.R.D. couldn't load that information. Please try again shortly.",ephemeral:true}).catch(()=>{});}
 });
 await client.login(args.botToken);
}
