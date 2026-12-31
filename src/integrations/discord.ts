import {Client,GatewayIntentBits,Partials,REST,Routes,SlashCommandBuilder,EmbedBuilder,ActionRowBuilder,ButtonBuilder,ButtonStyle,StringSelectMenuBuilder,ModalBuilder,TextInputBuilder,TextInputStyle} from "discord.js";
import {createWriteStream} from "node:fs";
import {readFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {mkdir,rename,unlink} from "node:fs/promises";
import {join,basename,extname} from "node:path";
import {pipeline} from "node:stream/promises";
import {Readable} from "node:stream";
import {randomUUID} from "node:crypto";

const VIDEO_EXTENSIONS=new Set([".mp4",".mov",".m4v",".webm"]);
type SocialHealth={toolkit:string;status:string;alias?:string;accountId?:string};
async function getSocialHealth(apiKey:string,userId:string):Promise<SocialHealth[]>{
 const base="https://backend.composio.dev/api/v3.1";
 const query=new URLSearchParams();
 query.append("user_ids",userId);
 for(const toolkit of ["instagram","tiktok","youtube"])query.append("toolkit_slugs",toolkit);
 query.set("limit","100");
 const response=await fetch(base+"/connected_accounts?"+query.toString(),{headers:{"x-api-key":apiKey},signal:AbortSignal.timeout(12000)});
 if(!response.ok)throw new Error("Composio connection health check failed ("+response.status+").");
 const payload=await response.json() as any;
 const accounts=Array.isArray(payload.items)?payload.items:[];
 return ["instagram","tiktok","youtube"].map(toolkit=>{
  const matches=accounts.filter((account:any)=>String(account.toolkit?.slug??"").toLowerCase()===toolkit);
  const active=matches.find((account:any)=>String(account.status??"").toUpperCase()==="ACTIVE"&&!account.is_disabled&&!account.isDisabled);
  const pending=matches.find((account:any)=>["INITIATED","INITIALIZING"].includes(String(account.status??"").toUpperCase()));
  const account=active??pending??matches[0];
  return {toolkit,status:active?"CONNECTED":pending?"PENDING":account?String(account.status??"NEEDS_ATTENTION").toUpperCase():"NOT_CONNECTED",alias:account?.alias,accountId:account?.id};
 });
}

async function stageComposioVideo(apiKey:string,toolkit:string,toolSlug:string,filename:string,mime:string,bytes:Buffer){
 const base="https://backend.composio.dev/api/v3.1";
 const headers={"x-api-key":apiKey,"Content-Type":"application/json"};
 const response=await fetch(base+"/files/upload/request",{method:"POST",headers,body:JSON.stringify({toolkit_slug:toolkit,tool_slug:toolSlug,filename,mimetype:mime,md5:createHash("md5").update(bytes).digest("hex")}),signal:AbortSignal.timeout(20000)});
 if(!response.ok)throw new Error("Composio media staging failed ("+response.status+"): "+(await response.text()).slice(0,400));
 const staged=await response.json() as any;
 const putUrl=staged.new_presigned_url??staged.newPresignedUrl;
 const s3key=staged.key;
 if(!putUrl||!s3key)throw new Error("Composio did not return a usable media upload reference.");
 const uploaded=await fetch(putUrl,{method:"PUT",headers:{"Content-Type":mime},body:new Uint8Array(bytes),signal:AbortSignal.timeout(120000)});
 if(!uploaded.ok)throw new Error("Composio media storage upload failed ("+uploaded.status+").");
 return {name:filename,mimetype:mime,s3key};
}
async function executeComposio(apiKey:string,toolSlug:string,userId:string,toolArgs:any){
 const response=await fetch("https://backend.composio.dev/api/v3.1/tools/execute/"+toolSlug,{method:"POST",headers:{"x-api-key":apiKey,"Content-Type":"application/json"},body:JSON.stringify({user_id:userId,version:"latest",arguments:toolArgs}),signal:AbortSignal.timeout(180000)});
 const payload=await response.json() as any;
 if(!response.ok||payload.successful===false||payload.error)throw new Error(toolSlug+" failed ("+response.status+"): "+JSON.stringify(payload).slice(0,900));
 return payload.data??payload;
}
function socialHealthEmbeds(health:SocialHealth[],verified:boolean){
 const all=health.every(item=>item.status==="CONNECTED");
 const brand:{[key:string]:{label:string;emoji:string;color:number;icon:string}}={
  instagram:{label:"Instagram",emoji:"📸",color:0xe4405f,icon:"https://cdn.simpleicons.org/instagram/E4405F"},
  tiktok:{label:"TikTok",emoji:"♪",color:0x25f4ee,icon:"https://cdn.simpleicons.org/tiktok/FFFFFF"},
  youtube:{label:"YouTube",emoji:"▶",color:0xff0033,icon:"https://cdn.simpleicons.org/youtube/FF0033"}
 };
 const hero=new EmbedBuilder()
  .setColor(all?0x22c55e:0xf59e0b)
  .setTitle(all?"🎉 You're connected. Let's make something.":"Your social connection status")
  .setDescription(all
   ?"**All systems go!** Your creator accounts are linked to S.W.O.R.D. and ready for the next publishing setup step.\n\n✨ Three platforms. One command centre."
   :"Here's the live connection check. Complete any outstanding sign-ins and refresh to update your status.")
  .setFooter({text:verified?"LIVE CHECK • Composio connection status":"S.W.O.R.D. • Connection health"});
 const cards=health.map(item=>{
  const config=brand[item.toolkit]??{label:item.toolkit.toUpperCase(),emoji:"🔗",color:0x64748b,icon:""};
  const connected=item.status==="CONNECTED";
  const pending=item.status==="PENDING";
  const title=connected?"CONNECTED":pending?"AUTHORIZATION PENDING":item.status==="NOT_CONNECTED"?"NOT CONNECTED":"NEEDS ATTENTION";
  const embed=new EmbedBuilder().setColor(connected?0x22c55e:pending?0xf59e0b:0x64748b)
   .setTitle((connected?"✅ ":"")+config.emoji+"  "+config.label+"  |  "+title)
   .setDescription(connected
    ?"Your account is securely linked.\n"+(item.alias?"**Account:** "+item.alias:"**S.W.O.R.D. connection active**")
    :pending?"Finish the open sign-in window, then refresh this check.":"Reconnect this platform to enable S.W.O.R.D. access.")
   .setFooter({text:"S.W.O.R.D. • "+(connected?"Connection verified":"Connection check")});
  if(config.icon)embed.setAuthor({name:config.label,iconURL:config.icon});
  return embed;
 });
 return [hero,...cards];
}

type IngestArgs={prisma:any;storageDir:string;botToken?:string;channelId?:string;maxBytes:number;logger:any;composioApiKey?:string;appBaseUrl:string};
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
    await args.prisma.publishingJob.create({data:{source:"discord",ownerDiscordUserId:message.author.id,ownerGuildId:message.guildId??null,sourceMessageId:message.id,sourceChannelId:message.channelId,originalFileName:original,storedFileName,mimeType:attachment.contentType||"application/octet-stream",fileSize:attachment.size,status:"queued"}});
    const job=await args.prisma.publishingJob.findUnique({where:{sourceMessageId:message.id}});
    const controls=[
     new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("sword:generate:"+job.id).setLabel("Generate caption?").setStyle(ButtonStyle.Success),new ButtonBuilder().setCustomId("sword:edit:"+job.id).setLabel("Edit caption").setStyle(ButtonStyle.Secondary),new ButtonBuilder().setCustomId("sword:schedule:"+job.id).setLabel("Schedule").setStyle(ButtonStyle.Secondary)),
     new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(new StringSelectMenuBuilder().setCustomId("sword:platforms:"+job.id).setPlaceholder("Choose Instagram, TikTok or YouTube").setMinValues(1).setMaxValues(3).addOptions({label:"Instagram",value:"meta"},{label:"TikTok",value:"tiktok"},{label:"YouTube",value:"youtube"})),
     new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("sword:approve:"+job.id).setLabel("Approve").setStyle(ButtonStyle.Success),new ButtonBuilder().setCustomId("sword:publish-youtube:"+job.id).setLabel("Publish YouTube Short (Public)").setStyle(ButtonStyle.Primary),new ButtonBuilder().setCustomId("sword:analytics:"+job.id).setLabel("View analytics").setStyle(ButtonStyle.Secondary)),
     new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("sword:publish-instagram:"+job.id).setLabel("Publish Instagram Reel").setStyle(ButtonStyle.Primary),new ButtonBuilder().setCustomId("sword:publish-tiktok:"+job.id).setLabel("Publish TikTok").setStyle(ButtonStyle.Primary))
    ];
    await message.reply({content:"S.W.O.R.D. received **"+original+"** and added it to your publishing queue. Would you like me to generate a caption?",components:controls});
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
   const intakeChannel=await client.channels.fetch(args.channelId!);
   if(intakeChannel?.isTextBased()&&"setName" in intakeChannel&&intakeChannel.name!=="development"){
    await (intakeChannel as any).setName("development","Use this channel as the S.W.O.R.D. development workspace; channel ID and upload intake remain unchanged");
    args.logger.info({channelId:args.channelId},"Renamed S.W.O.R.D. upload channel to #development; upload intake remains bound to the same channel ID");
   }
  }catch(error){args.logger.warn(error,"Could not rename the S.W.O.R.D. intake channel to #development; check Manage Channels permission");}
  try{
   const commands=[
    new SlashCommandBuilder().setName("queue").setDescription("Show the latest videos received by S.W.O.R.D."),
    new SlashCommandBuilder().setName("queue-clear").setDescription("Remove unwanted queued videos without affecting published records"),
    new SlashCommandBuilder().setName("connect-socials").setDescription("Connect or reuse your saved Instagram, TikTok and YouTube accounts"),
    new SlashCommandBuilder().setName("social-status").setDescription("Check whether your Instagram, TikTok and YouTube accounts are connected"),
    new SlashCommandBuilder().setName("sword-status").setDescription("Check S.W.O.R.D. intake and queue status"),
    new SlashCommandBuilder().setName("tva-setup").setDescription("Create the T.V.A. H.Q. channel layout without deleting existing content"),
    new SlashCommandBuilder().setName("sword-help").setDescription("Show S.W.O.R.D. commands and upload instructions")
   ].map(x=>x.toJSON());
   const rest=new REST({version:"10"}).setToken(args.botToken!);
   await rest.put(Routes.applicationCommands(client.user!.id),{body:commands});
   args.logger.info("S.W.O.R.D. Discord slash commands registered");
  }catch(error){args.logger.error(error,"Could not register S.W.O.R.D. slash commands");}
 });
 client.on("interactionCreate",async interaction=>{
  try{
   if(interaction.isButton()&&interaction.customId==="sword:connections:verify"){
    if(!interaction.inGuild()||!interaction.guildId){await interaction.reply({content:"Run this inside your S.W.O.R.D. server.",ephemeral:true});return;}
    if(!args.composioApiKey){await interaction.reply({content:"Connection checks are unavailable because Composio is not configured.",ephemeral:true});return;}
    await interaction.deferReply({ephemeral:true});
    const health=await getSocialHealth(args.composioApiKey,"sword:"+interaction.guildId+":"+interaction.user.id);
    const all=health.every(item=>item.status==="CONNECTED");
    const row=new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("sword:connections:verify").setLabel("Refresh connection status").setStyle(ButtonStyle.Primary));
    await interaction.editReply({content:all?"**Connection successful - Instagram, TikTok and YouTube are all connected to your Discord account.**":"Connection check complete. Finish any pending authorisations, then tap refresh.",embeds:socialHealthEmbeds(health,true),components:[row]});
    return;
   }
   if(interaction.isButton()&&interaction.customId==="sword:clear-queue:confirm"){
    if(!interaction.inGuild()){await interaction.reply({content:"Run this in your server.",ephemeral:true});return;}
    const member=await interaction.guild!.members.fetch(interaction.user.id);
    if(!member.permissions.has("Administrator")&&!member.permissions.has("ManageGuild")){await interaction.reply({content:"Only a server administrator can clear the queue.",ephemeral:true});return;}
    await interaction.deferReply({ephemeral:true});
    const jobs=await args.prisma.publishingJob.findMany({where:{status:"queued"}});
    let removedFiles=0;
    for(const job of jobs){await unlink(join(args.storageDir,job.storedFileName)).then(()=>{removedFiles++;}).catch(()=>{});}
    const result=await args.prisma.publishingJob.deleteMany({where:{status:"queued"}});
    await interaction.editReply({content:"Queue cleared. Removed "+result.count+" queued video record(s) and "+removedFiles+" stored media file(s). Published/non-queued records were left untouched."});return;
   }
   if(interaction.isButton()&&interaction.customId==="sword:clear-queue:cancel"){
    await interaction.update({content:"Queue clearing cancelled. No videos were removed.",components:[]});return;
   }
   if(interaction.isButton()&&interaction.customId.startsWith("sword:")){
    const [,action,jobId]=interaction.customId.split(":");
    const job=await args.prisma.publishingJob.findUnique({where:{id:jobId}});
    if(!job){await interaction.reply({content:"I couldn't find that queued video. Run /queue to refresh.",ephemeral:true});return;}
    if(action==="generate"){await interaction.reply({content:"AI caption generation is not connected yet. You can use Edit caption to write and save one manually.",ephemeral:true});return;}
    if(action==="edit"){
     const modal=new ModalBuilder().setCustomId("sword:caption:"+jobId).setTitle("Edit caption");
     modal.addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(new TextInputBuilder().setCustomId("caption").setLabel("Post caption (not video subtitles)").setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(2200).setValue(job.caption??"")));
     await interaction.showModal(modal);return;
    }
    if(action==="schedule"){
     const modal=new ModalBuilder().setCustomId("sword:time:"+jobId).setTitle("Schedule publication (UTC)");
     modal.addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(new TextInputBuilder().setCustomId("when").setLabel("YYYY-MM-DD HH:mm (UTC)").setPlaceholder("2026-12-22 18:30").setStyle(TextInputStyle.Short).setRequired(true)));
     await interaction.showModal(modal);return;
    }
    if(action==="publish-youtube"){
     if(!args.composioApiKey){await interaction.reply({content:"YouTube publishing is not configured on S.W.O.R.D. (missing Composio project key).",ephemeral:true});return;}
     if(!job.ownerDiscordUserId||!job.ownerGuildId||!interaction.inGuild()||interaction.user.id!==job.ownerDiscordUserId||interaction.guildId!==job.ownerGuildId){await interaction.reply({content:"Only the Discord user who uploaded this video can publish it through their connected YouTube account.",ephemeral:true});return;}
     if(!job.approved){await interaction.reply({content:"This video has not been approved yet. Press Approve first; no content has been published.",ephemeral:true});return;}
     const selected=JSON.parse(job.targetPlatforms||"[]") as string[];
     if(!selected.includes("youtube")){await interaction.reply({content:"Select YouTube in the platform selector before publishing.",ephemeral:true});return;}
     const prior=await args.prisma.auditEvent.findFirst({where:{action:"youtube.upload",detail:{contains:jobId}}});
     if(prior){await interaction.reply({content:"S.W.O.R.D. has already recorded a YouTube upload for this video. I won't send a duplicate.",ephemeral:true});return;}
     await interaction.deferReply({ephemeral:true});
     const userId="sword:"+job.ownerGuildId+":"+job.ownerDiscordUserId;
     const filePath=join(args.storageDir,job.storedFileName);
     const bytes=await readFile(filePath);
     const mime=job.mimeType&&job.mimeType.startsWith("video/")?job.mimeType:"video/mp4";
     const base="https://backend.composio.dev/api/v3.1";
     const headers={"x-api-key":args.composioApiKey,"Content-Type":"application/json"};
     const staged=await fetch(base+"/files/upload/request",{method:"POST",headers,body:JSON.stringify({toolkit_slug:"youtube",tool_slug:"YOUTUBE_MULTIPART_UPLOAD_VIDEO",filename:job.originalFileName,mimetype:mime,md5:createHash("md5").update(bytes).digest("hex")}),signal:AbortSignal.timeout(20000)});
     if(!staged.ok)throw new Error("Composio file staging failed ("+staged.status+"): "+(await staged.text()).slice(0,500));
     const stage=await staged.json() as any;
     const putUrl=stage.new_presigned_url??stage.newPresignedUrl;
     const s3key=stage.key;
     if(!putUrl||!s3key)throw new Error("Composio did not return a usable file upload reference.");
     const uploaded=await fetch(putUrl,{method:"PUT",headers:{"Content-Type":mime},body:bytes,signal:AbortSignal.timeout(120000)});
     if(!uploaded.ok)throw new Error("Composio storage upload failed ("+uploaded.status+").");
     const title=job.originalFileName.replace(/\\.[^.]+$/,"").slice(0,100)||"S.W.O.R.D. private test upload";
     const executed=await fetch(base+"/tools/execute/YOUTUBE_MULTIPART_UPLOAD_VIDEO",{method:"POST",headers,body:JSON.stringify({user_id:userId,version:"latest",arguments:{title,description:String(job.caption??""),categoryId:"22",privacyStatus:"public",tags:["S.W.O.R.D.","Shorts"],videoFile:{name:job.originalFileName,mimetype:mime,s3key}}}),signal:AbortSignal.timeout(180000)});
     const result=await executed.json() as any;
     if(!executed.ok)throw new Error("YouTube upload failed ("+executed.status+"): "+JSON.stringify(result).slice(0,900));
     const data=result.data??result;
     const videoId=data.id??data.videoId??data.video?.id??data.data?.id;
     if(!videoId)throw new Error("Composio returned a response but no YouTube video ID: "+JSON.stringify(result).slice(0,900));
     await args.prisma.publishingJob.update({where:{id:jobId},data:{status:"published",targetPlatforms:JSON.stringify(["youtube"]),error:null,approved:true}});
     await args.prisma.auditEvent.create({data:{action:"youtube.upload",provider:"YOUTUBE",outcome:"success",detail:JSON.stringify({jobId,videoId,privacyStatus:"public",userId})}});
     await interaction.editReply({content:"**YouTube Short uploaded publicly.**\nPrivacy requested: **Public**\n[Open video](https://youtu.be/"+videoId+")\n[Check privacy in YouTube Studio](https://studio.youtube.com/video/"+videoId+"/edit)"});return;
    }

    if(action==="publish-instagram"||action==="publish-tiktok"){
     if(!args.composioApiKey){await interaction.reply({content:"Publishing is unavailable: S.W.O.R.D. has no Composio project key.",ephemeral:true});return;}
     if(!job.ownerDiscordUserId||!job.ownerGuildId||!interaction.inGuild()||interaction.user.id!==job.ownerDiscordUserId||interaction.guildId!==job.ownerGuildId){await interaction.reply({content:"Only the Discord user who uploaded this video can publish it through their connected accounts.",ephemeral:true});return;}
     if(!job.approved){await interaction.reply({content:"This video has not been approved yet. Press Approve first; no content has been published.",ephemeral:true});return;}
     const selected=JSON.parse(job.targetPlatforms||"[]") as string[];
     const provider=action==="publish-instagram"?"meta":"tiktok";
     if(!selected.includes(provider)){await interaction.reply({content:"Select "+(provider==="meta"?"Instagram":"TikTok")+" in the platform selector before publishing.",ephemeral:true});return;}
     const actionNames=provider==="meta"?["instagram.reel.publish"]:["tiktok.video.submit","tiktok.video.complete"];
     const prior=await args.prisma.auditEvent.findFirst({where:{action:{in:actionNames},detail:{contains:jobId}}});
     if(prior){await interaction.reply({content:"S.W.O.R.D. has already recorded a submission for this platform and video. I won't send a duplicate.",ephemeral:true});return;}
     if(job.status==="processing"){await interaction.reply({content:"This video is already processing on a platform. Wait for its result before starting another upload.",ephemeral:true});return;}
     await interaction.deferReply({ephemeral:true});
     const userId="sword:"+job.ownerGuildId+":"+job.ownerDiscordUserId;
     const bytes=await readFile(join(args.storageDir,job.storedFileName));
     const mime=job.mimeType&&job.mimeType.startsWith("video/")?job.mimeType:"video/mp4";
     const caption=String(job.caption??"").slice(0,2200);
     if(provider==="meta"){
      const profile=await executeComposio(args.composioApiKey,"INSTAGRAM_GET_USER_INFO",userId,{ig_user_id:"me",fields:"id,username,account_type"});
      const igUserId=profile.id??profile.data?.id;
      if(!igUserId)throw new Error("Instagram did not return a Business/Creator account ID. Confirm the connected Instagram account is a Business or Creator profile.");
      const videoFile=await stageComposioVideo(args.composioApiKey,"instagram","INSTAGRAM_POST_IG_USER_MEDIA",job.originalFileName,mime,bytes);
      const container=await executeComposio(args.composioApiKey,"INSTAGRAM_POST_IG_USER_MEDIA",userId,{ig_user_id:String(igUserId),video_file:videoFile,media_type:"REELS",caption,share_to_feed:true});
      const creationId=container.id??container.data?.id;
      if(!creationId)throw new Error("Instagram did not return a Reel container ID: "+JSON.stringify(container).slice(0,700));
      const published=await executeComposio(args.composioApiKey,"INSTAGRAM_POST_IG_USER_MEDIA_PUBLISH",userId,{ig_user_id:String(igUserId),creation_id:String(creationId),max_wait_seconds:300,poll_interval_seconds:5});
      const mediaId=published.id??published.data?.id;
      if(!mediaId)throw new Error("Instagram did not confirm a published media ID: "+JSON.stringify(published).slice(0,700));
      const completedPlatforms=[...new Set([...(await args.prisma.auditEvent.findMany({where:{detail:{contains:jobId},outcome:"success"},select:{action:true}})).map((x:any)=>x.action==="instagram.reel.publish"?"meta":x.action==="tiktok.video.submit"?"tiktok":null).filter(Boolean),provider])];
      const allDone=selected.every((p:string)=>completedPlatforms.includes(p));
      await args.prisma.publishingJob.update({where:{id:jobId},data:{status:allDone?"published":"partial",error:null}});
      await args.prisma.auditEvent.create({data:{action:"instagram.reel.publish",provider:"META",outcome:"success",detail:JSON.stringify({jobId,mediaId,userId})}});
      await interaction.editReply({content:"**Instagram Reel published successfully.**\nMedia ID: "+mediaId+"\n[Open Instagram](https://www.instagram.com/)"});return;
     }
     const creator=await executeComposio(args.composioApiKey,"TIKTOK_QUERY_CREATOR_INFO",userId,{});
     const privacy=creator.privacy_level_options??creator.data?.privacy_level_options??creator.data?.data?.privacy_level_options??[];
     if(!Array.isArray(privacy)||!privacy.includes("PUBLIC_TO_EVERYONE"))throw new Error("TikTok does not currently allow public posting for this connected app/account. Available privacy settings: "+(Array.isArray(privacy)?privacy.join(", "):"not returned")+". No upload was sent.");
     const file=await stageComposioVideo(args.composioApiKey,"tiktok","TIKTOK_UPLOAD_VIDEOS",job.originalFileName,mime,bytes);
     const result=await executeComposio(args.composioApiKey,"TIKTOK_UPLOAD_VIDEOS",userId,{files_to_upload:[file],caption,publish:true,privacy_level:"PUBLIC_TO_EVERYONE"});
     const uploadResult=result.results?.[0]??result.data?.results?.[0]??result.data?.data?.results?.[0];
     if(uploadResult?.error)throw new Error("TikTok upload failed: "+String(uploadResult.error).slice(0,700));
     const publishId=uploadResult?.publish_id??result.publish_id??result.data?.publish_id??result.data?.data?.publish_id;
     if(!publishId)throw new Error("TikTok did not return a publish ID: "+JSON.stringify(result).slice(0,700));
     await args.prisma.auditEvent.create({data:{action:"tiktok.video.submit",provider:"TIKTOK",outcome:"submitted",detail:JSON.stringify({jobId,publishId,privacyLevel:"PUBLIC_TO_EVERYONE",userId})}});
     const pollDelays=[5000,10000,20000];
     let finalStatus:any=null;
     for(const wait of pollDelays){
      await new Promise(resolve=>setTimeout(resolve,wait));
      finalStatus=await executeComposio(args.composioApiKey,"TIKTOK_FETCH_PUBLISH_STATUS",userId,{publish_id:publishId});
      const state=String(finalStatus.status??finalStatus.data?.status??finalStatus.data?.data?.status??"").toUpperCase();
      if(state==="PUBLISH_COMPLETE"||state==="SUCCESS"||state==="COMPLETE")break;
      if(state==="FAILED"||state==="ERROR"){throw new Error("TikTok processing failed: "+String(finalStatus.fail_reason??finalStatus.data?.fail_reason??JSON.stringify(finalStatus)).slice(0,700));}
     }
     const state=String(finalStatus?.status??finalStatus?.data?.status??finalStatus?.data?.data?.status??"").toUpperCase();
     const done=state==="PUBLISH_COMPLETE"||state==="SUCCESS"||state==="COMPLETE";
     if(done){
      const completedPlatforms=[...new Set([...(await args.prisma.auditEvent.findMany({where:{detail:{contains:jobId},outcome:"success"},select:{action:true}})).map((x:any)=>x.action==="instagram.reel.publish"?"meta":x.action==="tiktok.video.submit"?"tiktok":null).filter(Boolean),"tiktok"])];
      const allDone=selected.every((p:string)=>completedPlatforms.includes(p));
      await args.prisma.publishingJob.update({where:{id:jobId},data:{status:allDone?"published":"partial",error:null}});
      await args.prisma.auditEvent.create({data:{action:"tiktok.video.complete",provider:"TIKTOK",outcome:"success",detail:JSON.stringify({jobId,publishId,userId})}});
      await (interaction as any).editReply({content:"**TikTok video published successfully.**\\nPrivacy: **Public**\\nPublish ID: "+publishId});return;
     }
     await args.prisma.publishingJob.update({where:{id:jobId},data:{status:"processing",error:null}});
     await (interaction as any).editReply({content:"**TikTok accepted the private video, but processing is still underway.**\\nPrivacy: **Public**\\nPublish ID: "+publishId+"\\nS.W.O.R.D. has not retried the upload, to prevent duplicates."});return;

    }
    if(action==="approve"){await args.prisma.publishingJob.update({where:{id:jobId},data:{approved:true}});await interaction.reply({content:"Approved and saved. Choose **Publish Instagram Reel** or **Publish TikTok** when you are ready to publish.",ephemeral:true});return;}
    if(action==="analytics"){await interaction.reply({ephemeral:true,embeds:[new EmbedBuilder().setColor(0x39d98a).setTitle("Video activity").setDescription("**"+job.originalFileName+"**\nQueue status: "+job.status+"\nApproved: "+(job.approved?"Yes":"No")+"\nCaption: "+(job.caption?"Saved":"Not added")+"\nScheduled: "+(job.scheduledAt?new Date(job.scheduledAt).toISOString():"Not scheduled")+"\nPlatform views and engagement will appear after publishing integrations are connected.") ]});return;}
   }
   if(interaction.isStringSelectMenu()&&interaction.customId.startsWith("sword:platforms:")){
    const jobId=interaction.customId.split(":")[2];await args.prisma.publishingJob.update({where:{id:jobId},data:{targetPlatforms:JSON.stringify(interaction.values)}});
    await interaction.reply({content:"Destinations saved: "+interaction.values.map(v=>v==="meta"?"Instagram":v==="tiktok"?"TikTok":"YouTube").join(", ")+". This does not publish the video.",ephemeral:true});return;
   }
   if(interaction.isModalSubmit()&&interaction.customId.startsWith("sword:caption:")){
    const jobId=interaction.customId.split(":")[2];const caption=interaction.fields.getTextInputValue("caption");
    await args.prisma.publishingJob.update({where:{id:jobId},data:{caption}});await interaction.reply({content:"Caption saved to your publishing queue.",ephemeral:true});return;
   }
   if(interaction.isModalSubmit()&&interaction.customId.startsWith("sword:time:")){
    const jobId=interaction.customId.split(":")[2];const raw=interaction.fields.getTextInputValue("when").trim();
    if(!/^\\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2}$/.test(raw)){await interaction.reply({content:"Use YYYY-MM-DD HH:mm in UTC, for example 2026-12-22 18:30.",ephemeral:true});return;}
    const date=new Date(raw.replace(" ","T")+":00Z");if(Number.isNaN(date.getTime())||date.getTime()<=Date.now()){await interaction.reply({content:"Please enter a valid future UTC date and time.",ephemeral:true});return;}
    await args.prisma.publishingJob.update({where:{id:jobId},data:{scheduledAt:date}});await interaction.reply({content:"Schedule saved for "+date.toISOString()+". Automatic posting is not active until platform publishing is connected.",ephemeral:true});return;
   }
   if(!interaction.isChatInputCommand())return;
   if(interaction.commandName==="social-status"){
    if(!interaction.inGuild()||!interaction.guildId){await interaction.reply({content:"Run this inside your S.W.O.R.D. server.",ephemeral:true});return;}
    if(!args.composioApiKey){await interaction.reply({content:"Connection checks are unavailable because Composio is not configured.",ephemeral:true});return;}
    await interaction.deferReply({ephemeral:true});
    const health=await getSocialHealth(args.composioApiKey,"sword:"+interaction.guildId+":"+interaction.user.id);
    const all=health.every(item=>item.status==="CONNECTED");
    const row=new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("sword:connections:verify").setLabel("Refresh connection status").setStyle(ButtonStyle.Primary));
    await interaction.editReply({content:all?"**Connection successful - Instagram, TikTok and YouTube are all connected.**":"Connection check complete. Finish any pending authorisations, then refresh.",embeds:socialHealthEmbeds(health,true),components:[row]});
    return;
   }
   if(interaction.commandName==="connect-socials"){
    if(!interaction.inGuild()||!interaction.guild){await interaction.reply({content:"Run this command inside your server.",ephemeral:true});return;}
    await interaction.deferReply({ephemeral:true});
    if(!args.composioApiKey){await interaction.editReply({content:"Composio is not configured on the server. The deployment is missing COMPOSIO_API_KEY; I have left the login flow safely disabled rather than exposing credentials."});return;}
    const userId="sword:"+interaction.guildId+":"+interaction.user.id;
    const base="https://backend.composio.dev/api/v3.1";
    const headers={"x-api-key":args.composioApiKey,"Content-Type":"application/json"};
    const request=(url:string,init:RequestInit={})=>fetch(url,{...init,headers:{...headers,...(init.headers||{})},signal:AbortSignal.timeout(12000)});

    const accountQuery=new URLSearchParams();
    accountQuery.append("user_ids",userId);
    accountQuery.append("toolkit_slugs","instagram");
    accountQuery.append("toolkit_slugs","tiktok");
    accountQuery.append("toolkit_slugs","youtube");
    accountQuery.set("limit","100");
    const existingResponse=await request(base+"/connected_accounts?"+accountQuery.toString());
    if(!existingResponse.ok){const detail=(await existingResponse.text()).slice(0,700);throw new Error("Composio saved-connection lookup failed ("+existingResponse.status+"): "+detail);}
    const existingPayload=await existingResponse.json() as any;
    const existingAccounts=Array.isArray(existingPayload.items)?existingPayload.items:[];
    const list=await request(base+"/auth_configs?toolkit_slug=instagram,tiktok,youtube&is_composio_managed=true&limit=200");
    if(!list.ok){const detail=(await list.text()).slice(0,700);throw new Error("Composio auth configuration lookup failed ("+list.status+"): "+detail);}
    const payload=await list.json() as any;
    const configs=Array.isArray(payload.items)?payload.items:[];
    const rows:string[]=[];
    for(const toolkit of ["instagram","tiktok","youtube"]){
     const matching=existingAccounts.filter((x:any)=>String(x.toolkit?.slug??"").toLowerCase()===toolkit);
     const active=matching.find((x:any)=>String(x.status??"").toUpperCase()==="ACTIVE"&&!x.is_disabled&&!x.isDisabled);
     if(active){
      const alias=active.alias?" ("+active.alias+")":"";
      rows.push("- **"+toolkit.toUpperCase()+"** - already connected"+alias+". S.W.O.R.D. will reuse the saved connection; no login needed.");
      continue;
     }
     const pending=matching.find((x:any)=>["INITIATED","INITIALIZING"].includes(String(x.status??"").toUpperCase()));
     if(pending){
      rows.push("- **"+toolkit.toUpperCase()+"** - sign-in is still pending. Finish the existing "+toolkit.toUpperCase()+" authorization tab; I haven't created another login link.");
      continue;
     }
     let auth=configs.find((x:any)=>x.toolkit?.slug?.toLowerCase()===toolkit&&x.status==="ENABLED"&&x.is_composio_managed!==false);
     if(!auth){
      const configured=await request(base+"/auth_configs",{method:"POST",body:JSON.stringify({toolkit:{slug:toolkit}})});
      if(!configured.ok){const detail=(await configured.text()).slice(0,500);args.logger.error({toolkit,status:configured.status,detail},"Composio managed auth config creation failed");rows.push("- "+toolkit.toUpperCase()+": couldn't initialise sign-in ("+configured.status+").");continue;}
      const createdConfig=await configured.json() as any;
      auth=createdConfig.auth_config??createdConfig;
      if(!auth?.id){args.logger.error({toolkit,response:createdConfig},"Composio auth config response had no id");rows.push("- "+toolkit.toUpperCase()+": Composio did not return an auth configuration ID.");continue;}
     }
     const linked=await request(base+"/connected_accounts/link",{method:"POST",body:JSON.stringify({auth_config_id:auth.id,user_id:userId})});
     if(!linked.ok){const detail=(await linked.text()).slice(0,500);args.logger.error({toolkit,status:linked.status,detail},"Composio connection link creation failed");rows.push("- "+toolkit.toUpperCase()+": sign-in request failed ("+linked.status+").");continue;}
     const result=await linked.json() as any;
     if(result.redirect_url)rows.push("- **"+toolkit.toUpperCase()+"** - [Connect "+toolkit.charAt(0).toUpperCase()+toolkit.slice(1)+" account]("+result.redirect_url+")");
     else rows.push("- "+toolkit.toUpperCase()+": Composio returned no sign-in URL.");
    }
    const platformNames=["INSTAGRAM","TIKTOK","YOUTUBE"];
    const platforms=[
     {key:"INSTAGRAM",label:"Instagram",icon:"https://cdn.simpleicons.org/instagram/E4405F",color:0xe4405f,mark:"📸"},
     {key:"TIKTOK",label:"TikTok",icon:"https://cdn.simpleicons.org/tiktok/FFFFFF",color:0x25f4ee,mark:"♪"},
     {key:"YOUTUBE",label:"YouTube",icon:"https://cdn.simpleicons.org/youtube/FF0033",color:0xff0033,mark:"▶"}
    ];
    const platformEmbeds=platforms.map(platform=>{
     const line=rows.find(row=>row.includes("**"+platform.key+"**"));
     const url=line?.match(/https?:\/\/\S+/)?.[0];
     const detail=url?"[Connect "+platform.label+" account]("+url+")":(line?.replace(/\*/g,"")??"Sign-in link unavailable.");
     return new EmbedBuilder().setColor(platform.color).setAuthor({name:platform.label,iconURL:platform.icon}).setTitle(platform.mark+"  "+platform.label).setDescription(detail).setFooter({text:"S.W.O.R.D. • Secure platform connection"});
    });
    const embed=new EmbedBuilder()
     .setColor(0x22c55e)
     .setTitle("Connect your social accounts")
     .setDescription("Choose the platform card below to connect your creator account. Each link opens that platform's own sign-in and permission screen.")
     .addFields(
      {name:"🔐 Connections are tied to your Discord user",value:"This is about **who owns the S.W.O.R.D. connection**, not whether your Instagram, TikTok or YouTube profile is private. Your social profiles can remain public. Tina should run **/connect-socials** from her own Discord account so her connections stay separate from yours.",inline:false},
      {name:"What to do",value:"1. Open each platform link.\n2. Sign in to the correct creator account.\n3. Approve the requested permissions.\n4. Return to Discord and verify.\n\n**Note:** Connecting accounts does not itself enable publishing or scheduling; those require separate permission and capability checks.",inline:false}
     )
     .setFooter({text:"S.W.O.R.D. • Social account setup"});
    const verifyRow=new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("sword:connections:verify").setLabel("I have connected - verify accounts").setStyle(ButtonStyle.Success));
    await interaction.editReply({content:"",embeds:[embed,...platformEmbeds],components:[verifyRow]});
    return;
   }
   if(interaction.commandName==="tva-setup"){
    if(!interaction.inGuild()||!interaction.guild){await interaction.reply({content:"Run this command inside T.V.A. H.Q.",ephemeral:true});return;}
    await interaction.deferReply({ephemeral:true});
    const member=await interaction.guild.members.fetch(interaction.user.id);
    if(!member.permissions.has("Administrator")&&!member.permissions.has("ManageGuild")){await interaction.editReply({content:"Only a server administrator can run this setup."});return;}
    const layout=[
     {name:"friday",legacyNames:["central command"],channels:["announcements","daily-briefing","system-status","agent-communications"]},
     {name:"sword distribution",legacyNames:[],channels:["development","rinqeu-uploads","tina-uploads","publishing-queue"]},
     {name:"nidavellir",legacyNames:["friday creative"],channels:["nidavellir-command","content-ideas","video-production"],renames:{"friday-command":"nidavellir-command"}},
     {name:"archives",legacyNames:[],channels:["content-library","completed-uploads"]}
    ];
    const createdCategories:string[]=[];const createdChannels:string[]=[];const renamedChannels:string[]=[];const existing:string[]=[];
    for(const group of layout){
     let category=interaction.guild.channels.cache.find(c=>c.type===4&&(c.name===group.name||group.legacyNames.includes(c.name)));
     if(category&&category.name!==group.name){await category.setName(group.name,"Rename creative workspace to Nidavellir");createdCategories.push(group.name+" (renamed)");}
     if(!category){category=await interaction.guild.channels.create({name:group.name,type:4,reason:"Create T.V.A. H.Q. channel layout"});createdCategories.push(group.name);}
     for(const name of group.channels){
      const previousName=name==="nidavellir-command"?"friday-command":name==="development"?"sword-uploads":undefined;
      let found=interaction.guild.channels.cache.find(c=>c.type===0&&(c.name===name||(previousName&&c.name===previousName)));
      if(found){
       if(found.name!==name){await found.setName(name,"Rename Friday creative command channel to Nidavellir");renamedChannels.push(found.name+" to "+name);}
       if(found.parentId!==category.id)await interaction.guild.channels.edit(found.id,{parent:category.id,reason:"Move creative workspace channel into Nidavellir"});
       existing.push(name);continue;
      }
      await interaction.guild.channels.create({name,type:0,parent:category.id,reason:"Create T.V.A. H.Q. channel layout"});
      createdChannels.push(name);
     }
    }
    await interaction.editReply({content:"T.V.A. H.Q. setup finished.\n\nCategories created: "+(createdCategories.join(", ")||"none")+
     "\nChannels created: "+(createdChannels.join(", ")||"none")+
     "\nChannels renamed: "+(renamedChannels.join(", ")||"none")+
     "\nExisting channels kept: "+(existing.join(", ")||"none")+
     "\n\nThe former Friday creative category is now Nidavellir. Its command channel is now #nidavellir-command; content-ideas and video-production are retained and placed under Nidavellir. No messages or roles were deleted. S.W.O.R.D. upload intake settings were not changed."});
    return;
   }
   if(interaction.commandName==="sword-help"){
    await interaction.reply({ephemeral:true,embeds:[new EmbedBuilder().setColor(0x39d98a).setTitle("S.W.O.R.D. command centre").setDescription("Upload a video in this channel to receive interactive controls for caption, platform selection, scheduling, approval and activity.").addFields({name:"/queue",value:"Show queued videos and controls."},{name:"/sword-status",value:"Check intake and queue status."},{name:"Limitations",value:"AI caption generation and actual social publishing are not connected yet. Scheduling and approval are saved only."})]});return;
   }
   if(interaction.commandName==="sword-status"){
    const count=await args.prisma.publishingJob.count();const queued=await args.prisma.publishingJob.count({where:{status:"queued"}});
    await interaction.reply({ephemeral:true,embeds:[new EmbedBuilder().setColor(0x39d98a).setTitle("S.W.O.R.D. status").addFields({name:"Discord intake",value:"Connected",inline:true},{name:"Total videos",value:String(count),inline:true},{name:"Awaiting publishing",value:String(queued),inline:true}).setFooter({text:"Social publishing is not connected yet."})]});return;
   }
   if(interaction.commandName==="queue-clear"){
    if(!interaction.inGuild()||!interaction.guild){await interaction.reply({content:"Run this command inside your server.",ephemeral:true});return;}
    const member=await interaction.guild.members.fetch(interaction.user.id);
    if(!member.permissions.has("Administrator")&&!member.permissions.has("ManageGuild")){await interaction.reply({content:"Only a server administrator can clear the queue.",ephemeral:true});return;}
    const count=await args.prisma.publishingJob.count({where:{status:"queued"}});
    if(count===0){await interaction.reply({content:"There are no queued videos to clear.",ephemeral:true});return;}
    const row=new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("sword:clear-queue:confirm").setLabel("Yes, clear queued videos").setStyle(ButtonStyle.Danger),new ButtonBuilder().setCustomId("sword:clear-queue:cancel").setLabel("Cancel").setStyle(ButtonStyle.Secondary));
    await interaction.reply({content:"This will permanently remove "+count+" queued video(s) and their stored media files. Published/non-queued records will not be touched. Are you sure?",components:[row],ephemeral:true});return;
   }
   if(interaction.commandName==="queue"){
    const jobs=await args.prisma.publishingJob.findMany({orderBy:{createdAt:"desc"},take:10});
    const description=jobs.length?jobs.map((j:any,i:number)=>"**"+(i+1)+". "+j.originalFileName+"** | "+j.status+" | "+(j.fileSize/1048576).toFixed(1)+" MB"+(j.caption?"\nCaption: saved":"\nCaption: not added")+(j.approved?"\nApproved":"")+(j.scheduledAt?"\nScheduled: "+new Date(j.scheduledAt).toISOString():"")).join("\n\n"):"No videos have been queued yet. Upload a video into this channel.";
    const components=jobs.length?[
     new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("sword:generate:"+jobs[0].id).setLabel("Generate caption?").setStyle(ButtonStyle.Success),new ButtonBuilder().setCustomId("sword:edit:"+jobs[0].id).setLabel("Edit caption").setStyle(ButtonStyle.Secondary),new ButtonBuilder().setCustomId("sword:schedule:"+jobs[0].id).setLabel("Schedule").setStyle(ButtonStyle.Secondary)),
     new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(new StringSelectMenuBuilder().setCustomId("sword:platforms:"+jobs[0].id).setPlaceholder("Choose platforms for newest video").setMinValues(1).setMaxValues(3).addOptions({label:"Instagram",value:"meta"},{label:"TikTok",value:"tiktok"},{label:"YouTube",value:"youtube"})),
     new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("sword:approve:"+jobs[0].id).setLabel("Approve").setStyle(ButtonStyle.Success),new ButtonBuilder().setCustomId("sword:analytics:"+jobs[0].id).setLabel("View analytics").setStyle(ButtonStyle.Primary)),
     new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("sword:publish-instagram:"+jobs[0].id).setLabel("Publish Instagram Reel").setStyle(ButtonStyle.Primary),new ButtonBuilder().setCustomId("sword:publish-tiktok:"+jobs[0].id).setLabel("Publish TikTok").setStyle(ButtonStyle.Primary))
    ]:[];
    await interaction.reply({ephemeral:true,embeds:[new EmbedBuilder().setColor(0x39d98a).setTitle("S.W.O.R.D. publishing queue").setDescription(description).setFooter({text:"Controls apply to the newest video. Approval and scheduling do not publish automatically."})],components});return;
   }
  }catch(error){
   args.logger.error({error,command:interaction.isChatInputCommand()?interaction.commandName:undefined,userId:interaction.user?.id},"S.W.O.R.D. interaction failed");
   if(interaction.isRepliable()){
    const message="S.W.O.R.D. couldn't complete that action: "+(error instanceof Error?error.message:"Unexpected error").slice(0,1200);
    if(interaction.deferred)await interaction.editReply({content:message}).catch(e=>args.logger.error(e,"Could not edit deferred Discord interaction"));
    else if(interaction.replied)await interaction.followUp({content:message,ephemeral:true}).catch(()=>{});
    else await interaction.reply({content:message,ephemeral:true}).catch(()=>{});
   }
  }
 });
 await client.login(args.botToken);
}
