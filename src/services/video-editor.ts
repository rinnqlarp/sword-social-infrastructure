import {spawn} from "node:child_process";
import {mkdir,readFile,writeFile,stat} from "node:fs/promises";
import {join} from "node:path";
import {randomUUID} from "node:crypto";

type RunResult={stdout:string;stderr:string};
function run(command:string,args:string[],maxBuffer=8*1024*1024):Promise<RunResult>{
 return new Promise((resolve,reject)=>{
  const child=spawn(command,args,{stdio:["ignore","pipe","pipe"]});
  let stdout="",stderr="";
  child.stdout.on("data",d=>{stdout+=d.toString();if(stdout.length>maxBuffer)child.kill("SIGKILL");});
  child.stderr.on("data",d=>{stderr+=d.toString();if(stderr.length>maxBuffer)child.kill("SIGKILL");});
  child.on("error",reject);
  child.on("close",code=>code===0?resolve({stdout,stderr}):reject(new Error((stderr||command+" failed").slice(-5000))));
 });
}
async function durationOf(file:string):Promise<number>{
 const r=await run("ffprobe",["-v","error","-show_entries","format=duration","-of","default=noprint_wrappers=1:nokey=1",file]);
 const n=Number(r.stdout.trim());if(!Number.isFinite(n)||n<=0)throw new Error("Could not read the video duration.");return n;
}
type Segment={start:number;end:number};
async function detectSpeechSegments(input:string,duration:number):Promise<Segment[]>{
 const {stderr}=await run("ffmpeg",["-hide_banner","-i",input,"-af","silencedetect=noise=-42dB:d=0.85","-f","null","-"],16*1024*1024).catch(async e=>{
  const message=String(e);if(message.includes("No such file"))throw e;return {stdout:"",stderr:message};
 });
 const starts=[...stderr.matchAll(/silence_start: ([0-9.]+)/g)].map(m=>Number(m[1]));
 const ends=[...stderr.matchAll(/silence_end: ([0-9.]+)/g)].map(m=>Number(m[1]));
 const silences:Segment[]=[];
 for(let i=0;i<starts.length;i++){const start=starts[i],end=ends[i]??duration;if(end>start)silences.push({start,end});}
 const speech:Segment[]=[];let cursor=0;
 for(const silence of silences){
  const end=Math.max(cursor,silence.start-0.12);
  if(end-cursor>=0.35)speech.push({start:cursor,end});
  cursor=Math.max(cursor,silence.end+0.12);
 }
 if(duration-cursor>=0.35)speech.push({start:cursor,end:duration});
 if(!speech.length||speech.reduce((n,s)=>n+s.end-s.start,0)<duration*0.25)return [{start:0,end:duration}];
 return speech;
}
async function renderBase(input:string,output:string,segments:Segment[]){
 const args=["-y","-hide_banner","-i",input];
 if(segments.length===1&&segments[0].start===0){
  args.push("-vf","scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,fps=60,setsar=1","-af","loudnorm=I=-16:TP=-1.5:LRA=11","-c:v","libx264","-preset","veryfast","-crf","24","-pix_fmt","yuv420p","-c:a","aac","-b:a","128k","-movflags","+faststart",output);
 }else{
  const filters:string[]=[];const labels:string[]=[];
  segments.forEach((s,i)=>{
   filters.push("[0:v]trim=start="+s.start.toFixed(3)+":end="+s.end.toFixed(3)+",setpts=PTS-STARTPTS[v"+i+"]");
   filters.push("[0:a]atrim=start="+s.start.toFixed(3)+":end="+s.end.toFixed(3)+",asetpts=PTS-STARTPTS[a"+i+"]");
   labels.push("[v"+i+"][a"+i+"]");
  });
  filters.push(labels.join("")+"concat=n="+segments.length+":v=1:a=1[vcat][acat]");
  filters.push("[vcat]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,fps=60,setsar=1[v]");
  filters.push("[acat]loudnorm=I=-16:TP=-1.5:LRA=11[a]");
  args.push("-filter_complex",filters.join(";"),"-map","[v]","-map","[a]","-c:v","libx264","-preset","veryfast","-crf","24","-pix_fmt","yuv420p","-c:a","aac","-b:a","128k","-movflags","+faststart",output);
 }
 await run("ffmpeg",args,16*1024*1024);
}
async function transcribeAndSubtitle(video:string,workDir:string,apiKey?:string):Promise<boolean>{
 if(!apiKey)return false;
 const audio=join(workDir,"speech.mp3");
 await run("ffmpeg",["-y","-i",video,"-vn","-ac","1","-ar","16000","-b:a","64k",audio]);
 const info=await stat(audio);if(info.size>24*1024*1024)throw new Error("The extracted audio is too large for automatic subtitle transcription. The edited video was still rendered.");
 const form=new FormData();const audioBytes=await readFile(audio);const audioBuffer=audioBytes.buffer.slice(audioBytes.byteOffset,audioBytes.byteOffset+audioBytes.byteLength) as ArrayBuffer;form.append("file",new Blob([audioBuffer]), "speech.mp3");form.append("model","whisper-1");form.append("response_format","verbose_json");
 const response=await fetch("https://api.openai.com/v1/audio/transcriptions",{method:"POST",headers:{Authorization:"Bearer "+apiKey},body:form});
 if(!response.ok)throw new Error("Automatic subtitle transcription failed: "+(await response.text()).slice(0,500));
 const data=await response.json() as {segments?:Array<{start:number;end:number;text:string}>};
 const segments=(data.segments??[]).filter(s=>s.text?.trim());
 if(!segments.length)return false;
 const assTime=(n:number)=>{const cs=Math.round(n*100);const h=Math.floor(cs/360000),m=Math.floor(cs%360000/6000),s=Math.floor(cs%6000/100);return h+":"+String(m).padStart(2,"0")+":"+String(s).padStart(2,"0")+"."+String(cs%100).padStart(2,"0");};
 const clean=(s:string)=>s.replace(/\\/g,"\\\\").replace(/{/g,"\\{").replace(/}/g,"\\}").replace(/\n/g," ");
 const header="[Script Info]\nScriptType: v4.00+\nPlayResX: 1080\nPlayResY: 1920\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Dosis,68,&H00FFFFFF,&H0000FF00,&H00101010,&H80000000,-1,0,0,0,100,100,0,0,1,5,2,2,90,90,250,1\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n";
 const events=segments.map(s=>"Dialogue: 0,"+assTime(s.start)+","+assTime(s.end)+",Default,,0,0,0,,{\\q2}"+clean(s.text.trim())).join("\n");
 const ass=join(workDir,"captions.ass");await writeFile(ass,header+events,"utf8");
 const subtitled=join(workDir,"subtitled.mp4");
 await run("ffmpeg",["-y","-i",video,"-vf","ass="+ass.replace(/:/g,"\\:")," -c:v".trim(),"libx264","-preset","veryfast","-crf","24","-c:a","copy","-movflags","+faststart",subtitled]);
 await writeFile(video,await readFile(subtitled));
 return true;
}
export type EditResult={filePath:string;duration:number;inputDuration:number;removedSeconds:number;subtitles:boolean;bytes:number};
export async function editVideo(input:string,storageDir:string,apiKey?:string):Promise<EditResult>{
 const id=randomUUID(),workDir=join(storageDir,"dume",id);await mkdir(workDir,{recursive:true});
 const source=join(workDir,"source.mp4"),output=join(workDir,"edited-"+id+".mp4");
 const inputBytes=await stat(input);if(inputBytes.size>500*1024*1024)throw new Error("Video exceeds the 500 MB D.U.M.-E. limit.");
 const {copyFile}=await import("node:fs/promises");await copyFile(input,source);
 const inputDuration=await durationOf(source);if(inputDuration>1800)throw new Error("For this first version, videos must be 30 minutes or shorter.");
 const segments=await detectSpeechSegments(source,inputDuration);
 await renderBase(source,output,segments);
 let subtitles=false;
 try{subtitles=await transcribeAndSubtitle(output,workDir,apiKey);}catch(error){if(!String(error).includes("too large"))throw error;}
 const duration=await durationOf(output),bytes=(await stat(output)).size;
 return {filePath:output,duration,inputDuration,removedSeconds:Math.max(0,inputDuration-duration),subtitles,bytes};
}
