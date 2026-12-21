const toast=document.getElementById('toast');let timer;function notify(m){toast.textContent=m;toast.classList.add('show');clearTimeout(timer);timer=setTimeout(()=>toast.classList.remove('show'),5200)}
const names={meta:'Instagram / Meta',tiktok:'TikTok',youtube:'YouTube'};
async function refresh(){try{const [ar,sr]=await Promise.all([fetch('/api/accounts'),fetch('/api/integrations/status')]);if(!ar.ok||!sr.ok)throw new Error();const {accounts}=await ar.json(),{providers}=await sr.json();document.querySelectorAll('.platform').forEach(card=>{const b=card.querySelector('.connect'),p=b.dataset.provider,account=accounts.find(x=>x.provider.toLowerCase()===p),state=card.querySelector('.connection');if(account){state.textContent='CONNECTED · '+(account.username||account.displayName||'ACCOUNT');state.style.color='var(--green)';b.textContent='Reconnect ↗'}else if(providers[p]?.configured){state.textContent='READY TO AUTHORISE';state.style.color='var(--green)';b.textContent='Login & connect ↗'}else{state.textContent='APP CREDENTIALS NEEDED';state.style.color='#e6c986';b.textContent='Setup required'}});document.querySelector('.metric strong').textContent=String(accounts.length).padStart(2,'0');document.querySelector('.metric-state').textContent='LOCAL ONLINE';document.querySelector('.metric-state').style.color='var(--green)';document.querySelector('.metric small').textContent='Private API on this device'}catch{document.querySelectorAll('.platform .connection').forEach(x=>{x.textContent='LOCAL BACKEND OFFLINE';x.style.color='#e6c986'});document.querySelectorAll('.connect').forEach(b=>{b.textContent='Start local app';b.disabled=true});document.querySelector('.metric-state').textContent='OFFLINE';document.querySelector('.metric small').textContent='Run setup.ps1 on your computer'}}
document.querySelectorAll('.connect').forEach(b=>b.addEventListener('click',async()=>{try{const r=await fetch('/api/integrations/status');if(!r.ok)throw new Error();const d=await r.json();if(!d.providers[b.dataset.provider]?.configured){notify('Add the provider Client ID / Key and Secret to your local .env file, restart S.W.O.R.D., then connect. See the setup guide.');return}location.href='/oauth/'+b.dataset.provider+'/start'}catch{notify('S.W.O.R.D. is not running locally. Start it on your computer first.')}}));
document.querySelectorAll('.nav-link').forEach(a=>a.addEventListener('click',()=>{document.querySelectorAll('.nav-link').forEach(x=>x.classList.remove('active'));a.classList.add('active')}));
refresh();const params=new URLSearchParams(location.search);if(params.has('connected')){notify(names[params.get('connected')]+' connected and saved locally.');history.replaceState({},'',location.pathname);refresh()}

async function refreshIntake(){
 const discord=document.getElementById('discord-state'),drive=document.getElementById('drive-state'),summary=document.getElementById('queue-summary');
 try{
  const [statusRes,jobsRes]=await Promise.all([fetch('/api/integrations/status'),fetch('/api/jobs')]);
  if(!statusRes.ok||!jobsRes.ok)throw new Error();
  const status=await statusRes.json(),jobs=(await jobsRes.json()).jobs||[];
  discord.textContent=status.sources?.discord?.configured?'BOT CONFIGURED':'ADD BOT TOKEN + CHANNEL';
  discord.style.color=status.sources?.discord?.configured?'var(--green)':'#e6c986';
  drive.textContent=status.sources?.googleDrive?.configured?'CONNECTED':'OPTIONAL · NOT CONNECTED';
  drive.style.color=status.sources?.googleDrive?.configured?'var(--green)':'var(--muted)';
  const queued=jobs.filter(j=>j.status==='queued').length;
  summary.textContent=jobs.length?jobs.length+' file(s) received · '+queued+' awaiting publishing':'No files received yet. Upload a video in the configured Discord channel.';
  const list=document.getElementById('queue-list');
  if(list){const esc=v=>String(v??'').replace(/[&<>\"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',\"'\":'&#39;'}[c]));list.innerHTML=jobs.length?jobs.map(j=>'<div class=\"queue-row\" style=\"display:flex;justify-content:space-between;gap:12px;padding:14px 0;border-bottom:1px solid var(--line)\"><div><b>'+esc(j.originalFileName)+'</b><p>'+new Date(j.createdAt).toLocaleString()+' · '+(Number(j.fileSize)/1048576).toFixed(1)+' MB</p></div><span class=\"tag\">'+esc(j.status).toUpperCase()+'</span></div>').join(''):'<div><b>Queue is empty</b><p>Upload a video in #sword-uploads to add your first item.</p></div>';}
 }catch{
  if(discord)discord.textContent='CLOUD SERVICE OFFLINE';
  if(summary)summary.textContent='Connect the deployed S.W.O.R.D. backend to view incoming files.';
 }
}
document.getElementById('refresh-queue')?.addEventListener('click',refreshIntake);
refreshIntake();setInterval(refreshIntake,15000);
