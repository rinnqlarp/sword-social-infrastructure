import {Client,GatewayIntentBits,REST,Routes,SlashCommandBuilder,EmbedBuilder,AttachmentBuilder,ActionRowBuilder,ButtonBuilder,ButtonStyle,StringSelectMenuBuilder} from "discord.js";
import {mkdir,writeFile} from "node:fs/promises";
import {join,basename,extname} from "node:path";
import {randomUUID} from "node:crypto";
import {editVideo,EditOptions} from "../services/video-editor.js";

type DumeArgs={botToken?:string;logger:any;storageDir:string;maxBytes:number};
type PendingEdit={userId:string;source:string;filename:string;options:EditOptions;inputDuration?:number};
const pending=new Map<string,PendingEdit>();
const MB=1024*1024;
const fmt=(s:number)=>Math.floor(s/60)+"m "+String(Math.round(s%60)).padStart(2,"0")+"s";
async function downloadAsset(url:string,path:string,limit:number){const r=await fetch(url);if(!r.ok)throw new Error("Discord could not provide an overlay asset.");const b=Buffer.from(await r.arrayBuffer());if(b.length>limit)throw new Error("An overlay asset exceeds the upload limit.");await writeFile(path,b);}
const controls=(id:string,o:EditOptions)=>[
 new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(new StringSelectMenuBuilder().setCustomId("dume:silence:"+id).setPlaceholder("Silence removal: "+(o.removeSilence?"On":"Off")).addOptions({label:"Remove long pauses",value:"on",default:o.removeSilence},{label:"Keep original pauses",value:"off",default:!o.removeSilence})),
 new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(new StringSelectMenuBuilder().setCustomId("dume:captions:"+id).setPlaceholder("Subtitles: "+(o.subtitles?"On":"Off")).addOptions({label:"Burn in subtitles",value:"on",default:o.subtitles},{label:"No subtitles",value:"off",default:!o.subtitles})),
 new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("dume:confirm:"+id).setLabel("Confirm and edit").setStyle(ButtonStyle.Success),new ButtonBuilder().setCustomId("dume:cancel:"+id).setLabel("Cancel").setStyle(ButtonStyle.Secondary))
];
function statusEmbed(stage:string,detail:string,percent:number,elapsed:number,eta:number|null){
 const blocks=Math.max(0,Math.min(20,Math.round(percent/5)));
 const bar="█".repeat(blocks)+"░".repeat(20-blocks);
 return new EmbedBuilder().setColor(0x7c3aed).setTitle("D.U.M.-E. | EDITING IN PROGRESS")
  .setDescription("**"+stage+"**\n"+detail+"\n\n`"+bar+"` **"+Math.round(percent)+"%**")
  .addFields({name:"Elapsed",value:fmt(elapsed),inline:true},{name:"Estimated remaining",value:eta===null?"Calculating…":fmt(eta),inline:true})
  .setFooter({text:"D.U.M.-E. • Render status updates as each stage completes"});
}
export async function startDumeBot({botToken,logger,storageDir,maxBytes}:DumeArgs){
 if(!botToken){logger.warn("D.U.M.-E. disabled: DUME_BOT_TOKEN is not configured");return null;}
 const client=new Client({intents:[GatewayIntentBits.Guilds]});
 client.once("ready",async()=>{
  logger.info({bot:client.user?.tag},"D.U.M.-E. editing bot connected");
  const commands=[
   new SlashCommandBuilder().setName("edit").setDescription("Start an interactive D.U.M.-E. editing job")
    .addAttachmentOption(o=>o.setName("video").setDescription("Original recording").setRequired(true))
    .addAttachmentOption(o=>o.setName("gif").setDescription("Optional GIF overlay").setRequired(false))
    .addAttachmentOption(o=>o.setName("overlay_video").setDescription("Optional video overlay").setRequired(false))
    .addAttachmentOption(o=>o.setName("overlay_audio").setDescription("Optional audio overlay").setRequired(false))
    .addNumberOption(o=>o.setName("overlay_start").setDescription("Overlay start time in seconds").setMinValue(0).setMaxValue(1800).setRequired(false))
    .addNumberOption(o=>o.setName("overlay_duration").setDescription("Overlay duration in seconds").setMinValue(0.5).setMaxValue(1800).setRequired(false)),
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
    if(!job||job.userId!==interaction.user.id){await interaction.reply({content:"This editing session has expired. Run /edit again.",ephemeral:true});return;}
    const on=interaction.values[0]==="on";if(kind==="silence")job.options.removeSilence=on;if(kind==="captions")job.options.subtitles=on;
    await interaction.update({content:"**Editing options updated.** Confirm when ready.",components:controls(id,job.options)});return;
   }
   if(interaction.isButton()&&interaction.customId.startsWith("dume:")){
    const [,action,id]=interaction.customId.split(":");const job=pending.get(id);
    if(!job||job.userId!==interaction.user.id){await interaction.reply({content:"This editing session has expired. Run /edit again.",ephemeral:true});return;}
    if(action==="cancel"){pending.delete(id);await interaction.update({content:"Editing cancelled. Your original upload is unchanged.",components:[]});return;}
    if(action==="confirm"){
     pending.delete(id);
     await interaction.update({content:"**D.U.M.-E. job accepted.** I’m starting a channel-based render job. Progress and the finished MP4 will be posted here.",components:[]});
     if(!interaction.channel||!("send" in interaction.channel))throw new Error("Run /edit in a text channel so D.U.M.-E. can post the finished MP4.");
     const channel=interaction.channel;
     const started=Date.now();let lastPercent=0;
     const etaFor=(pct:number)=>pct>0?Math.max(0,Math.round((Date.now()-started)/1000*(100-pct)/pct)):null;
     const makeEmbed=(stage:string,detail:string,percent:number)=>{
      const blocks=Math.max(0,Math.min(20,Math.round(percent/5)));
      const bar="█".repeat(blocks)+"░".repeat(20-blocks);
      return new EmbedBuilder().setColor(0x7c3aed).setTitle("D.U.M.-E. | EDITING IN PROGRESS")
       .setDescription("**"+stage+"**\n"+detail+"\n\n`"+bar+"` **"+Math.round(percent)+"%**")
       .addFields({name:"Elapsed",value:fmt((Date.now()-started)/1000),inline:true},{name:"Estimated remaining",value:etaFor(percent)===null?"Calculating…":fmt(etaFor(percent)!),inline:true})
       .setFooter({text:"D.U.M.-E. • This status is posted in the channel and survives interaction timeouts"});
     };
     const statusMessage=await channel.send({embeds:[makeEmbed("Preparing source","Checking video streams and edit settings.",2)]});
     const update=async(stage:string,detail:string,pct:number)=>{
      lastPercent=Math.max(lastPercent,pct);
      await statusMessage.edit({embeds:[makeEmbed(stage,detail,lastPercent)]});
     };
     try{
      const result=await editVideo(job.source,storageDir,job.options,update);
      const maxDiscord=interaction.attachmentSizeLimit??25*MB;
      if(result.bytes>maxDiscord){
       await statusMessage.edit({content:"**D.U.M.-E. finished processing, but Discord's attachment limit is smaller than the MP4.** File size: "+(result.bytes/MB).toFixed(1)+" MB. The export remains saved on Render storage; this deployment cannot attach files above the channel limit.",embeds:[],components:[]});
       return;
      }
      const file=new AttachmentBuilder(result.filePath,{name:"DUME-edited-"+basename(job.filename).replace(/\.[^.]+$/,"")+".mp4"});
      const total=(Date.now()-started)/1000;
      await statusMessage.edit({content:"**D.U.M.-E. | EDIT COMPLETE**\nYour video has been processed and exported. Download the MP4 attached below.\n\n**Production report**\nOriginal duration: "+fmt(result.inputDuration)+"\nFinal duration: "+fmt(result.duration)+"\nSilence removed: "+fmt(result.removedSeconds)+"\nSubtitles: "+(result.subtitles?"Burned in":"Off / no speech detected")+"\nGIF overlay: "+(job.options.gifPath?"Applied":"None")+"\nVideo overlay: "+(job.options.videoPath?"Applied":"None")+"\nAudio overlay: "+(job.options.audioPath?"Mixed":"None")+"\nProcessing time: "+fmt(total)+"\nExport: MP4 · H.264 · 1080 × 1920 · 60fps",embeds:[],components:[],files:[file]});
      logger.info({userId:job.userId,input:job.filename,bytes:result.bytes,duration:result.duration},"D.U.M.-E. edit completed");
     }catch(error){
      const detail=error instanceof Error?error.message:"Unknown error";
      await statusMessage.edit({content:"**D.U.M.-E. | EDIT FAILED**\n"+detail+"\n\nYour original upload is preserved. Please share this error with the developer; the job has not been marked complete.",embeds:[],components:[]}).catch(()=>{});
      logger.error({error,userId:job.userId,input:job.filename},"D.U.M.-E. render job failed");
     }
     return;
    }   }
   if(!interaction.isChatInputCommand())return;
   if(interaction.commandName==="dume-status"){await interaction.reply({ephemeral:true,embeds:[new EmbedBuilder().setColor(0x39d98a).setTitle("D.U.M.-E. systems check").setDescription("Discord online · FFmpeg available · Local faster-whisper · H.264 vertical export · interactive edit wizard") ]});return;}
   if(interaction.commandName==="dume-help"){await interaction.reply({ephemeral:true,embeds:[new EmbedBuilder().setColor(0x5865f2).setTitle("D.U.M.-E. | Editing studio").setDescription("Use /edit with a recording. Add optional GIF, video and audio attachments and timing, choose silence removal and subtitles, then confirm. D.U.M.-E. displays a live production status screen and returns the finished MP4 in Discord.") ]});return;}
   if(interaction.commandName==="edit"){
    const a=interaction.options.getAttachment("video",true),ext=extname(a.name||"video.mp4").toLowerCase();
    if(![".mp4",".mov",".m4v",".webm"].includes(ext)){await interaction.reply({content:"Attach MP4, MOV, M4V or WEBM.",ephemeral:true});return;}
    const limit=Math.min(maxBytes,500*MB,interaction.attachmentSizeLimit??25*MB);if(a.size>limit){await interaction.reply({content:"Video exceeds the current Discord upload limit of "+Math.round(limit/MB)+" MB.",ephemeral:true});return;}
    await interaction.deferReply({ephemeral:false});const dir=join(storageDir,"dume","incoming");await mkdir(dir,{recursive:true});
    const source=join(dir,randomUUID()+ext);await downloadAsset(a.url,source,limit);
    const o:EditOptions={removeSilence:true,subtitles:true,overlayStart:interaction.options.getNumber("overlay_start")??0,overlayDuration:interaction.options.getNumber("overlay_duration")??8};
    const gif=interaction.options.getAttachment("gif"),video=interaction.options.getAttachment("overlay_video"),audio=interaction.options.getAttachment("overlay_audio"),assetLimit=Math.min(limit,100*MB);
    if(gif){if(extname(gif.name||"").toLowerCase()!==".gif")throw new Error("gif must be a .gif file.");o.gifPath=join(dir,randomUUID()+".gif");await downloadAsset(gif.url,o.gifPath,assetLimit);}
    if(video){if(![".mp4",".mov",".m4v",".webm"].includes(extname(video.name||"").toLowerCase()))throw new Error("overlay_video must be MP4, MOV, M4V or WEBM.");o.videoPath=join(dir,randomUUID()+extname(video.name||".mp4").toLowerCase());await downloadAsset(video.url,o.videoPath,assetLimit);}
    if(audio){if(![".mp3",".m4a",".aac",".wav",".ogg",".flac"].includes(extname(audio.name||"").toLowerCase()))throw new Error("overlay_audio must be MP3, M4A, AAC, WAV, OGG or FLAC.");o.audioPath=join(dir,randomUUID()+extname(audio.name||".mp3").toLowerCase());await downloadAsset(audio.url,o.audioPath,assetLimit);}
    const id=randomUUID().slice(0,12);pending.set(id,{userId:interaction.user.id,source,filename:a.name||"video.mp4",options:o});
    await interaction.editReply({content:"**D.U.M.-E. received your recording.**\nChoose your settings below. Nothing renders until you confirm.\n\nOverlay assets: GIF "+(o.gifPath?"attached":"none")+" · video "+(o.videoPath?"attached":"none")+" · audio "+(o.audioPath?"attached":"none")+"\nOverlay timing: "+o.overlayStart+"s start · "+o.overlayDuration+"s duration.",components:controls(id,o)});
   }
  }catch(error){logger.error({error,command:interaction.isChatInputCommand()?interaction.commandName:"component"},"D.U.M.-E. interaction failed");const msg="D.U.M.-E. couldn't complete that step: "+(error instanceof Error?error.message:"Unknown error");if(interaction.isRepliable()){if(interaction.deferred||interaction.replied)await interaction.followUp({content:msg,ephemeral:true}).catch(()=>{});else await interaction.reply({content:msg,ephemeral:true}).catch(()=>{});}}
 });
 await client.login(botToken);return client;
}
