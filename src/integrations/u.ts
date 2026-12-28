import {Client,GatewayIntentBits,REST,Routes,SlashCommandBuilder,EmbedBuilder} from "discord.js";
type Args={botToken?:string;logger:any};
export async function startUBot({botToken,logger}:Args){
 if(!botToken){logger.warn("U disabled: U_BOT_TOKEN is not configured");return null;}
 const client=new Client({intents:[GatewayIntentBits.Guilds]});
 client.once("ready",async()=>{
  logger.info({bot:client.user?.tag},"U connected");
  const defs=[["u-status","Check U. file service status"],["u-help","Show U. file handling responsibilities"]].map(([command,description])=>new SlashCommandBuilder().setName(command).setDescription(description).toJSON());
  try{await new REST({version:"10"}).setToken(botToken).put(Routes.applicationCommands(client.user!.id),{body:defs});logger.info("U commands registered");}
  catch(error){logger.error(error,"U command registration failed");}
 });
 client.on("interactionCreate",async interaction=>{
  if(!interaction.isChatInputCommand())return;
  const title="U | File transfer and storage coordination";
  await interaction.reply({ephemeral:true,embeds:[new EmbedBuilder().setColor(0x64748b).setTitle(title).setDescription("**Discord connection:** Online\n**Responsibility:** File transfer and storage coordination\n\nThis bot identity is separate. Its full workflow is not enabled yet.") ]});
 });
 await client.login(botToken);return client;
}
