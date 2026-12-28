import {Client,GatewayIntentBits,REST,Routes,SlashCommandBuilder,EmbedBuilder} from "discord.js";
type Args={botToken?:string;logger:any};
export async function startEdithBot({botToken,logger}:Args){
 if(!botToken){logger.warn("Edith disabled: EDITH_BOT_TOKEN is not configured");return null;}
 const client=new Client({intents:[GatewayIntentBits.Guilds]});
 client.once("ready",async()=>{
  logger.info({bot:client.user?.tag},"Edith connected");
  const defs=[["edith-status","Check E.D.I.T.H. analysis service status"],["edith-help","Show E.D.I.T.H. responsibilities"]].map(([command,description])=>new SlashCommandBuilder().setName(command).setDescription(description).toJSON());
  try{await new REST({version:"10"}).setToken(botToken).put(Routes.applicationCommands(client.user!.id),{body:defs});logger.info("Edith commands registered");}
  catch(error){logger.error(error,"Edith command registration failed");}
 });
 client.on("interactionCreate",async interaction=>{
  if(!interaction.isChatInputCommand())return;
  const title="Edith | Footage and visual asset analysis";
  await interaction.reply({ephemeral:true,embeds:[new EmbedBuilder().setColor(0x64748b).setTitle(title).setDescription("**Discord connection:** Online\n**Responsibility:** Footage and visual asset analysis\n\nThis bot identity is separate. Its full workflow is not enabled yet.") ]});
 });
 await client.login(botToken);return client;
}
