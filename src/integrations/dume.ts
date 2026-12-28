import {Client,GatewayIntentBits,REST,Routes,SlashCommandBuilder,EmbedBuilder,AttachmentBuilder} from "discord.js";
import {mkdir,writeFile} from "node:fs/promises";
import {join,basename,extname} from "node:path";
import {randomUUID} from "node:crypto";
import {editVideo} from "../services/video-editor.js";

type DumeArgs={botToken?:string;logger:any;storageDir:string;maxBytes:number;swordIntakeChannelId?:string};
const MB=1024*1024;
const fmt=(seconds:number)=>{const m=Math.floor(seconds/60),s=Math.round(seconds%60);return m+"m "+String(s).padStart(2,"0")+"s";};
export async function startDumeBot({botToken,logger,storageDir,maxBytes,swordIntakeChannelId}:DumeArgs){
 if(!botToken){logger.warn("D.U.M.-E. disabled: DUME_BOT_TOKEN is not configured");return null;}
 const client=new Client({intents:[GatewayIntentBits.Guilds]});
 client.once("ready",async()=>{
  logger.info({bot:client.user?.tag},"D.U.M.-E. editing bot connected");
  const commands=[
   new SlashCommandBuilder().setName("edit").setDescription("Edit a video and return an upload-ready MP4")
    .addAttachmentOption(option=>option.setName("video").setDescription("The original video to edit").setRequired(true)),
   new SlashCommandBuilder().setName("dume-status").setDescription("Check D.U.M.-E. editing pipeline readiness"),
   new SlashCommandBuilder().setName("dume-help").setDescription("Show D.U.M.-E. video editing instructions")
  ].map(command=>command.toJSON());
  try{await new REST({version:"10"}).setToken(botToken).put(Routes.applicationCommands(client.user!.id),{body:commands});logger.info("D.U.M.-E. slash commands registered");}
  catch(error){logger.error(error,"Could not register D.U.M.-E. slash commands");}
 });
 client.on("interactionCreate",async interaction=>{
  if(!interaction.isChatInputCommand())return;
  try{
   if(interaction.commandName==="dume-status"){
    await interaction.reply({ephemeral:true,embeds:[new EmbedBuilder().setColor(0x39d98a).setTitle("D.U.M.-E. systems check").setDescription("**Discord:** Online\n**FFmpeg:** Available in the Render container\n**Editing:** Vertical crop, silence trimming and H.264 export\n**Subtitles:** Local faster-whisper model (small, CPU)\n**S.W.O.R.D. handoff:** "+(swordIntakeChannelId?"Connected":"Not configured")+"\n**Output:** MP4, 1080 × 1920, 60fps")]});return;
   }
   if(interaction.commandName==="dume-help"){
    await interaction.reply({ephemeral:true,embeds:[new EmbedBuilder().setColor(0x5865f2).setTitle("D.U.M.-E. | Video production").setDescription("Upload a video with **/edit**. D.U.M.-E. trims long silent gaps, crops to vertical 9:16, normalises audio and exports H.264 at 1080 × 1920 / 60fps. It generates bold Dosis subtitles locally using an on-device Whisper model; no OpenAI API key or per-minute transcription credits are needed. The first edit downloads the model and may take longer.\n\nFor your first test, upload the original recording here. D.U.M.-E. will automatically send the finished MP4 to S.W.O.R.D.'s intake channel, where its publishing controls will appear.")]});return;
   }
   if(interaction.commandName==="edit"){
    const attachment=interaction.options.getAttachment("video",true);
    const ext=extname(attachment.name||"video.mp4").toLowerCase();
    if(![".mp4",".mov",".m4v",".webm"].includes(ext)){await interaction.reply({content:"Please attach an MP4, MOV, M4V or WEBM video.",ephemeral:true});return;}
    const limit=Math.min(maxBytes,500*MB,interaction.attachmentSizeLimit??25*MB);
    if(attachment.size>limit){await interaction.reply({content:"That video is too large. This server currently allows "+Math.round(limit/MB)+" MB per Discord attachment for D.U.M.-E.",ephemeral:true});return;}
    await interaction.deferReply();
    const jobDir=join(storageDir,"dume","incoming");await mkdir(jobDir,{recursive:true});
    const source=join(jobDir,randomUUID()+ext);
    const response=await fetch(attachment.url);
    if(!response.ok)throw new Error("Discord could not provide the uploaded video file.");
    const bytes=Buffer.from(await response.arrayBuffer());
    if(bytes.length>limit)throw new Error("The downloaded video exceeds the Discord attachment limit.");
    await writeFile(source,bytes);
    await interaction.editReply("**D.U.M.-E. has your footage.**\nChecking the audio, removing long pauses, loading its local speech model if needed, and building the vertical export now. This may take longer on the first edit.");
    const result=await editVideo(source,storageDir);
    const maxDiscord=interaction.attachmentSizeLimit??25*MB;
    if(result.bytes>maxDiscord){
     await interaction.editReply({content:"**The edit finished, but the MP4 is too large to attach in this Discord server.**\nFile size: "+(result.bytes/MB).toFixed(1)+" MB. The export is saved on the Render persistent disk; a secure download link will be added to the next delivery step."});
     return;
    }
    const file=new AttachmentBuilder(result.filePath,{name:"DUME-edited-"+basename(attachment.name||"video").replace(/\.[^.]+$/,"")+".mp4"});
    const details=[
     "**D.U.M.-E. export complete.**",
     "Original duration: "+fmt(result.inputDuration),
     "Edited duration: "+fmt(result.duration),
     "Silence removed: "+fmt(result.removedSeconds),
     "Subtitles: "+(result.subtitles?"Burned in using local Whisper":"No speech segments detected"),
     "Format: MP4 · H.264 · 1080 × 1920 · 60fps"
    ];
    if(swordIntakeChannelId){
     const channel=await client.channels.fetch(swordIntakeChannelId);
     if(!channel?.isTextBased()||!("send" in channel))throw new Error("S.W.O.R.D. intake channel is unavailable to D.U.M.-E. Check the channel ID and bot permissions.");
     await (channel as any).send({content:"**D.U.M.-E. finished edit** · Ready for S.W.O.R.D. publishing workflow.\\nOriginal: "+basename(attachment.name||"video")+" · "+fmt(result.inputDuration)+" → "+fmt(result.duration)+" · Silence removed: "+fmt(result.removedSeconds),files:[file]});
     details.push("**S.W.O.R.D. handoff:** Sent to <#"+swordIntakeChannelId+">. S.W.O.R.D. should create its publishing controls beneath the file.");
    }else{
     details.push("**S.W.O.R.D. handoff:** Not configured. Download the MP4 and upload it to the S.W.O.R.D. intake channel.");
    }
    await interaction.editReply({content:details.join("\n"),files:swordIntakeChannelId?[]:[file]});
    logger.info({userId:interaction.user.id,input:attachment.name,bytes:result.bytes,duration:result.duration},"D.U.M.-E. edit completed");
   }
  }catch(error){
   logger.error({error,command:interaction.commandName},"D.U.M.-E. interaction failed");
   const message="D.U.M.-E. couldn't finish that edit: "+(error instanceof Error?error.message:"Unknown error");
   if(interaction.isRepliable()){
    if(interaction.deferred)await interaction.editReply({content:message}).catch(()=>{});
    else if(interaction.replied)await interaction.followUp({content:message,ephemeral:true}).catch(()=>{});
    else await interaction.reply({content:message,ephemeral:true}).catch(()=>{});
   }
  }
 });
 await client.login(botToken);return client;
}
