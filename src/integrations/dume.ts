import {Client,GatewayIntentBits,REST,Routes,SlashCommandBuilder,EmbedBuilder,AttachmentBuilder,ActionRowBuilder,ButtonBuilder,ButtonStyle,StringSelectMenuBuilder} from "discord.js";
import {mkdir,writeFile} from "node:fs/promises";
import {join,basename,extname} from "node:path";
import {randomUUID} from "node:crypto";
import {editVideo} from "../services/video-editor.js";

type DumeArgs={botToken?:string;logger:any;storageDir:string;maxBytes:number};
type EditOptions={removeSilence:boolean;subtitles:boolean;gifPath?:string;videoPath?:string;audioPath?:string;overlayStart:number;overlayDuration:number};
type PendingEdit={userId:string;source:string;filename:string;options:EditOptions};
const pending=new Map<string,PendingEdit>();
async function downloadAsset(url:string,path:string,limit:number){const response=await fetch(url);if(!response.ok)throw new Error("Discord could not provide an overlay asset.");const bytes=Buffer.from(await response.arrayBuffer());if(bytes.length>limit)throw new Error("An overlay asset exceeds the upload limit.");await writeFile(path,bytes);}
const MB=1024*1024;
const fmt=(seconds:number)=>{const m=Math.floor(seconds/60),s=Math.round(seconds%60);return m+"m "+String(s).padStart(2,"0")+"s";};
const controls=(id:string,options:EditOptions)=>[
 new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(new StringSelectMenuBuilder().setCustomId("dume:silence:"+id).setPlaceholder("Silence removal: "+(options.removeSilence?"On":"Off")).addOptions({label:"Remove long pauses",value:"on",description:"Tighten the edit by removing long silent gaps",default:options.removeSilence},{label:"Keep original pauses",value:"off",description:"Preserve the original timing",default:!options.removeSilence})),
 new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(new StringSelectMenuBuilder().setCustomId("dume:captions:"+id).setPlaceholder("Subtitles: "+(options.subtitles?"On":"Off")).addOptions({label:"Burn in subtitles",value:"on",description:"Generate captions locally with Whisper",default:options.subtitles},{label:"No subtitles",value:"off",description:"Export without burned-in captions",default:!options.subtitles})),
 new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("dume:confirm:"+id).setLabel("Confirm and edit").setStyle(ButtonStyle.Success),new ButtonBuilder().setCustomId("dume:cancel:"+id).setLabel("Cancel").setStyle(ButtonStyle.Secondary))
];
export async function startDumeBot({botToken,logger,storageDir,maxBytes}:DumeArgs){
 if(!botToken){logger.warn("D.U.M.-E. disabled: DUME_BOT_TOKEN is not configured");return null;}
 const client=new Client({intents:[GatewayIntentBits.Guilds]});
 client.once("ready",async()=>{
  logger.info({bot:client.user?.tag},"D.U.M.-E. editing bot connected");
  const commands=[
   new SlashCommandBuilder().setName("edit").setDescription("Start an interactive D.U.M.-E. editing job").addAttachmentOption(o=>o.setName("video").setDescription("Original recording").setRequired(true))
    .addAttachmentOption(o=>o.setName("gif").setDescription("Optional GIF overlay").setRequired(false))
    .addAttachmentOption(o=>o.setName("overlay_video").setDescription("Optional video overlay").setRequired(false))
    .addAttachmentOption(o=>o.setName("overlay_audio").setDescription("Optional audio or music overlay").setRequired(false))
    .addNumberOption(o=>o.setName("overlay_start").setDescription("Overlay start time in seconds (default 0)").setMinValue(0).setMaxValue(1800).setRequired(false))
    .addNumberOption(o=>o.setName("overlay_duration").setDescription("Overlay duration in seconds (default 8)").setMinValue(0.5).setMaxValue(1800).setRequired(false)),
   new SlashCommandBuilder().setName("dume-status").setDescription("Check D.U.M.-E. editing pipeline readiness"),
   new SlashCommandBuilder().setName("dume-help").setDescription("Show D.U.M.-E. video editing instructions")
  ].map(c=>c.toJSON());
  try{await new REST({version:"10"}).setToken(botToken).put(Routes.applicationCommands(client.user!.id),{body:commands});logger.info("D.U.M.-E. slash commands registered");}
  catch(error){logger.error(error,"Could not register D.U.M.-E. slash commands");}
 });
 client.on("interactionCreate",async interaction=>{
  try{
   if(interaction.isStringSelectMenu()&&interaction.customId.startsWith("dume:")){
    const [,kind,id]=interaction.customId.split(":");const job=pending.get(id);
    if(!job||job.userId!==interaction.user.id){await interaction.reply({content:"This editing session has expired or belongs to another user. Run /edit again.",ephemeral:true});return;}
    const enabled=interaction.values[0]==="on";
    if(kind==="silence")job.options.removeSilence=enabled;
    if(kind==="captions")job.options.subtitles=enabled;
    await interaction.update({content:"**Editing options updated.** Review your choices, then confirm when ready.",components:controls(id,job.options)});return;
   }
   if(interaction.isButton()&&interaction.customId.startsWith("dume:")){
    const [,action,id]=interaction.customId.split(":");const job=pending.get(id);
    if(!job||job.userId!==interaction.user.id){await interaction.reply({content:"This editing session has expired or belongs to another user. Run /edit again.",ephemeral:true});return;}
    if(action==="cancel"){pending.delete(id);await interaction.update({content:"Editing job cancelled. Your original upload has not been changed.",components:[]});return;}
    if(action==="confirm"){
     pending.delete(id);await interaction.update({content:"**D.U.M.-E. confirmed your edit.** Rendering with your selected settings now. The first local Whisper run may take longer while its model downloads.",components:[]});
     const result=await editVideo(job.source,storageDir,job.options);
     const maxDiscord=interaction.attachmentSizeLimit??25*MB;
     if(result.bytes>maxDiscord){await interaction.followUp({content:"The edit completed, but the MP4 is "+(result.bytes/MB).toFixed(1)+" MB and exceeds this server's attachment limit. The export is saved on Render storage; secure delivery is not yet configured."});return;}
     const file=new AttachmentBuilder(result.filePath,{name:"DUME-edited-"+basename(job.filename).replace(/\.[^.]+$/,"")+".mp4"});
     await interaction.followUp({content:["**D.U.M.-E. export complete.**","Original: "+fmt(result.inputDuration),"Edited: "+fmt(result.duration),"Silence removal: "+(job.options.removeSilence?"On":"Off"),"Subtitles: "+(result.subtitles?"Burned in using local Whisper":"Off / no speech detected"),"Format: MP4 · H.264 · 1080 × 1920 · 60fps"].join("\n"),files:[file]});
     logger.info({userId:job.userId,input:job.filename,bytes:result.bytes},"D.U.M.-E. edit completed");return;
    }
   }
   if(!interaction.isChatInputCommand())return;
   if(interaction.commandName==="dume-status"){
    await interaction.reply({ephemeral:true,embeds:[new EmbedBuilder().setColor(0x39d98a).setTitle("D.U.M.-E. systems check").setDescription("**Discord:** Online\n**Editing:** FFmpeg H.264 vertical export\n**Subtitles:** Local faster-whisper (CPU)\n**Output:** MP4, 1080 × 1920, 60fps\n**Workflow:** Interactive edit options before rendering")]});return;
   }
   if(interaction.commandName==="dume-help"){
    await interaction.reply({ephemeral:true,embeds:[new EmbedBuilder().setColor(0x5865f2).setTitle("D.U.M.-E. | Editing studio").setDescription("Use **/edit** with your recording. Choose whether to remove long pauses and whether to burn in local Whisper subtitles, then press **Confirm and edit**. Your original upload is preserved. Attach optional **gif**, **overlay_video** and **overlay_audio** files directly to /edit. Use overlay_start and overlay_duration to set timing. GIF/video overlays appear centred near the bottom; audio is mixed into the original track.") ]});return;
   }
   if(interaction.commandName==="edit"){
    const attachment=interaction.options.getAttachment("video",true),ext=extname(attachment.name||"video.mp4").toLowerCase();
    if(![".mp4",".mov",".m4v",".webm"].includes(ext)){await interaction.reply({content:"Please attach an MP4, MOV, M4V or WEBM video.",ephemeral:true});return;}
    const limit=Math.min(maxBytes,500*MB,interaction.attachmentSizeLimit??25*MB);
    if(attachment.size>limit){await interaction.reply({content:"That video is too large. Current Discord upload limit: "+Math.round(limit/MB)+" MB.",ephemeral:true});return;}
    await interaction.deferReply({ephemeral:true});
    const dir=join(storageDir,"dume","incoming");await mkdir(dir,{recursive:true});
    const source=join(dir,randomUUID()+ext),response=await fetch(attachment.url);
    if(!response.ok)throw new Error("Discord could not provide the uploaded video.");
    const bytes=Buffer.from(await response.arrayBuffer());if(bytes.length>limit)throw new Error("Downloaded video exceeds the Discord attachment limit.");
    await writeFile(source,bytes);
    const id=randomUUID().slice(0,12),options={removeSilence:true,subtitles:true};
    pending.set(id,{userId:interaction.user.id,source,filename:attachment.name||"video.mp4",options});
    await interaction.editReply({content:"**D.U.M.-E. has received your recording.**\nChoose your edit settings below. Nothing will render until you press **Confirm and edit**.\n\nCurrent defaults: remove long pauses · local Whisper subtitles · vertical H.264 / 60fps.
    await interaction.editReply({content:"**D.U.M.-E. has received your recording.**\\nChoose your edit settings below. Nothing will render until you press **Confirm and edit**.\\n\\nCurrent defaults: remove long pauses · local Whisper subtitles · vertical H.264 / 60fps.\\nOverlays attached: GIF "+(options.gifPath?"yes":"no")+" · video "+(options.videoPath?"yes":"no")+" · audio "+(options.audioPath?"yes":"no")+". Timing: "+options.overlayStart+"s start, "+options.overlayDuration+"s duration.",components:controls(id,options)});
   }
  }catch(error){
   logger.error({error,command:interaction.isChatInputCommand()?interaction.commandName:"component"},"D.U.M.-E. interaction failed");
   const message="D.U.M.-E. couldn't complete that step: "+(error instanceof Error?error.message:"Unknown error");
   if(interaction.isRepliable()){if(interaction.deferred||interaction.replied)await interaction.followUp({content:message,ephemeral:true}).catch(()=>{});else await interaction.reply({content:message,ephemeral:true}).catch(()=>{});}
  }
 });
 await client.login(botToken);return client;
}
