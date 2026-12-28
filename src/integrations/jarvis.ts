import {Client,GatewayIntentBits,REST,Routes,SlashCommandBuilder,EmbedBuilder,PermissionFlagsBits,ChannelType} from "discord.js";
type Args={botToken?:string;logger:any};
export async function startJarvisBot({botToken,logger}:Args){
 if(!botToken){logger.warn("J.A.R.V.I.S. disabled: JARVIS_BOT_TOKEN is not configured");return null;}
 const client=new Client({intents:[GatewayIntentBits.Guilds]});
 client.once("ready",async()=>{
  logger.info({bot:client.user?.tag},"J.A.R.V.I.S. connected");
  const commands=[
   new SlashCommandBuilder().setName("tva-setup").setDescription("Set up the TVA server structure").setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
   new SlashCommandBuilder().setName("jarvis-status").setDescription("Check TVA coordination bot status"),
   new SlashCommandBuilder().setName("jarvis-help").setDescription("Show J.A.R.V.I.S. responsibilities")
  ].map(x=>x.toJSON());
  try{await new REST({version:"10"}).setToken(botToken).put(Routes.applicationCommands(client.user!.id),{body:commands});logger.info("J.A.R.V.I.S. commands registered");}
  catch(error){logger.error(error,"J.A.R.V.I.S. command registration failed");}
 });
 client.on("interactionCreate",async interaction=>{
  if(!interaction.isChatInputCommand())return;
  if(interaction.commandName==="jarvis-status"){
   await interaction.reply({ephemeral:true,embeds:[new EmbedBuilder().setColor(0x5865f2).setTitle("J.A.R.V.I.S. | TVA oversight").setDescription("**Bot connection:** Online\n**Role:** Coordination and server oversight\n**Other bots:** Operate independently under their own tokens.") ]});return;
  }
  if(interaction.commandName==="jarvis-help"){
   await interaction.reply({ephemeral:true,embeds:[new EmbedBuilder().setColor(0x5865f2).setTitle("J.A.R.V.I.S. command centre").setDescription("J.A.R.V.I.S. oversees the TVA network, server setup, coordination and system status.\n\n• /tva-setup — create the agreed channel structure\n• /jarvis-status — check this bot\n\nULTRON handles uploads. D.U.M.-E. handles editing. E.D.I.T.H. handles footage analysis. U. handles file movement.") ]});return;
  }
  if(interaction.commandName==="tva-setup"){
   if(!interaction.inGuild()||!interaction.guild){await interaction.reply({content:"Run this inside the TVA server.",ephemeral:true});return;}
   await interaction.deferReply({ephemeral:true});
   const member=await interaction.guild.members.fetch(interaction.user.id);
   if(!member.permissions.has(PermissionFlagsBits.Administrator)&&!member.permissions.has(PermissionFlagsBits.ManageGuild)){await interaction.editReply("Only a server administrator can run this setup.");return;}
   const layout=[
    {name:"command",channels:["announcements","system-status","agent-communications"]},
    {name:"uploads",channels:["rinqeu-uploads","tina-uploads","publishing-queue"]},
    {name:"production",channels:["nidavellir-command","content-ideas","video-production"]},
    {name:"archives",channels:["content-library","completed-uploads"]}
   ];
   const createdCategories:string[]=[],createdChannels:string[]=[],existing:string[]=[];
   for(const group of layout){
    let category=interaction.guild.channels.cache.find(c=>c.type===ChannelType.GuildCategory&&c.name===group.name);
    if(!category){category=await interaction.guild.channels.create({name:group.name,type:ChannelType.GuildCategory,reason:"J.A.R.V.I.S. TVA server setup"});createdCategories.push(group.name);}
    for(const name of group.channels){
     const found=interaction.guild.channels.cache.find(c=>c.type===ChannelType.GuildText&&c.name===name);
     if(found){if(found.parentId!==category.id)await found.setParent(category.id,{reason:"J.A.R.V.I.S. organise TVA channels"});existing.push(name);continue;}
     await interaction.guild.channels.create({name,type:ChannelType.GuildText,parent:category.id,reason:"J.A.R.V.I.S. TVA server setup"});createdChannels.push(name);
    }
   }
   await interaction.editReply("**TVA setup complete.**\nCategories created: "+(createdCategories.join(", ")||"none")+"\nChannels created: "+(createdChannels.join(", ")||"none")+"\nExisting channels retained: "+(existing.join(", ")||"none")+"\nNo messages or roles were deleted. ULTRON's upload intake channel ID is not changed.");
  }
 });
 await client.login(botToken);return client;
}
