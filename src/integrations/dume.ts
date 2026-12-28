import {Client,GatewayIntentBits,REST,Routes,SlashCommandBuilder,EmbedBuilder} from "discord.js";

type DumeArgs={botToken?:string;logger:any};
export async function startDumeBot({botToken,logger}:DumeArgs){
 if(!botToken){logger.warn("D.U.M.-E. bot disabled: DUME_BOT_TOKEN is not configured");return null;}
 const client=new Client({intents:[GatewayIntentBits.Guilds]});
 client.once("ready",async()=>{
  logger.info({bot:client.user?.tag},"D.U.M.-E. Discord bot connected");
  const commands=[
   new SlashCommandBuilder().setName("dume-status").setDescription("Check D.U.M.-E. editing service status"),
   new SlashCommandBuilder().setName("dume-help").setDescription("Show D.U.M.-E. video editing commands")
  ].map(command=>command.toJSON());
  try{
   const rest=new REST({version:"10"}).setToken(botToken);
   await rest.put(Routes.applicationCommands(client.user!.id),{body:commands});
   logger.info("D.U.M.-E. slash commands registered");
  }catch(error){logger.error(error,"Could not register D.U.M.-E. slash commands");}
 });
 client.on("interactionCreate",async interaction=>{
  if(!interaction.isChatInputCommand())return;
  try{
   if(interaction.commandName==="dume-status"){
    await interaction.reply({ephemeral:true,embeds:[new EmbedBuilder().setColor(0x39d98a).setTitle("D.U.M.-E. systems check").setDescription("**Discord connection:** Online\n**Bot identity:** Independent D.U.M.-E. application\n**Editing pipeline:** Not yet enabled\n\nThis confirms the bot is online; it does not claim that video rendering is ready.") ]});
    return;
   }
   if(interaction.commandName==="dume-help"){
    await interaction.reply({ephemeral:true,embeds:[new EmbedBuilder().setColor(0x5865f2).setTitle("D.U.M.-E. | Video production").setDescription("D.U.M.-E. is the dedicated video editing bot.\n\n**Current setup**\n• Separate Discord application and bot token\n• Independent slash-command registration\n• Hosted alongside S.W.O.R.D. on the existing Render service\n\n**Coming next**\n• Receive source footage\n• Configure cuts, zooms and subtitles\n• Render vertical 9:16 exports\n• Return finished files for S.W.O.R.D. distribution\n\nVideo processing is not active yet.") ]});
   }
  }catch(error){
   logger.error({error,command:interaction.commandName},"D.U.M.-E. interaction failed");
   if(interaction.isRepliable()){
    const message="D.U.M.-E. couldn't complete that command.";
    if(interaction.deferred)await interaction.editReply({content:message}).catch(()=>{});
    else if(interaction.replied)await interaction.followUp({content:message,ephemeral:true}).catch(()=>{});
    else await interaction.reply({content:message,ephemeral:true}).catch(()=>{});
   }
  }
 });
 await client.login(botToken);
 return client;
}
