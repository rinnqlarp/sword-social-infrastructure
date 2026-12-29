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
async function hasAudioStream(file:string):Promise<boolean>{
 const r=await run("ffprobe",["-v","error","-select_streams","a:0","-show_entries","stream=codec_type","-of","csv=p=0",file]);
 return r.stdout.trim().length>0;
}
async function runFfmpeg(args:string[],duration:number,progress?:EditProgress,rangeStart=35,rangeEnd=64){
 return new Promise<void>((resolve,reject)=>{
  const output=args[args.length-1];
  const commandArgs=[...args.slice(0,-1),"-progress","pipe:1","-nostats",output];
  const child=spawn("ffmpeg",commandArgs,{stdio:["ignore","pipe","pipe"]});
  let stderr="",buffer="",settled=false,lastProgress=0;
  const finish=(error?:Error)=>{if(settled)return;settled=true;clearTimeout(timeout);if(error)reject(error);else resolve();};
  const timeout=setTimeout(()=>{child.kill("SIGKILL");finish(new Error("FFmpeg render exceeded the 30-minute safety limit."));},30*60*1000);
  child.stdout.on("data",chunk=>{
   buffer+=chunk.toString();
   const lines=buffer.split(/\r?\n/);buffer=lines.pop()??"";
   for(const line of lines){
    if(line.startsWith("out_time_us=")||line.startsWith("out_time_ms=")){
     const micros=Number(line.slice(line.indexOf("=")+1));
     if(Number.isFinite(micros)&&duration>0){
      const pct=Math.max(rangeStart,Math.min(rangeEnd,rangeStart+micros/1000000/duration*(rangeEnd-rangeStart)));
      if(pct-lastProgress>=1){lastProgress=pct;void progress?.("Rendering edit","FFmpeg is encoding the vertical H.264 timeline ("+Math.round(pct)+"%).",pct).catch(()=>{});}
     }
    }
   }
  });
  child.stderr.on("data",chunk=>{stderr=(stderr+chunk.toString()).slice(-12000);});
  child.on("error",error=>finish(error));
  child.on("close",code=>code===0?finish():finish(new Error((stderr||"FFmpeg exited with code "+code).slice(-5000))));
 });
}
async function renderBase(input:string,output:string,segments:Segment[],progress?:EditProgress){
 const hasAudio=await hasAudioStream(input);
 const totalDuration=segments.reduce((sum,x)=>sum+x.end-x.start,0);
 const listPath=join(output+".concat.txt");
 const partPaths:string[]=[];
 let completed=0;
 for(let i=0;i<segments.length;i++){
  const segment=segments[i],segmentDuration=segment.end-segment.start;
  const part=join(output+".part-"+String(i).padStart(4,"0")+".mp4");
  const rangeStart=35+(completed/totalDuration)*29;
  const rangeEnd=35+((completed+segmentDuration)/totalDuration)*29;
  const args=["-y","-hide_banner","-ss",segment.start.toFixed(3),"-i",input,"-t",segmentDuration.toFixed(3),"-map","0:v:0"];
  if(hasAudio)args.push("-map","0:a:0");
  args.push("-vf","scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,fps=60,setsar=1");
  if(hasAudio)args.push("-af","loudnorm=I=-16:TP=-1.5:LRA=11");
  args.push("-c:v","libx264","-threads","1","-preset","ultrafast","-crf","24","-pix_fmt","yuv420p");
  if(hasAudio)args.push("-c:a","aac","-b:a","128k");
  args.push("-movflags","+faststart",part);
  await runFfmpeg(args,segmentDuration,progress,rangeStart,rangeEnd);
  partPaths.push(part);
  completed+=segmentDuration;
 }
 if(partPaths.length===1){
  const {copyFile}=await import("node:fs/promises");await copyFile(partPaths[0],output);
 }else{
  await writeFile(listPath,partPaths.map(p=>"file '"+p.replace(/'/g,"'\\''")+"'").join("\n"));
  await run("ffmpeg",["-y","-hide_banner","-f","concat","-safe","0","-i",listPath,"-c","copy","-movflags","+faststart",output],16*1024*1024);
 }
 const size=(await stat(output)).size;
 if(size<1024)throw new Error("FFmpeg completed without producing a valid MP4 output.");
}
async function transcribeAndSubtitle(video:string,workDir:string):Promise<boolean>{
 const ass=join(workDir,"captions.ass");
 await run("/opt/whisper-venv/bin/python",["/app/scripts/transcribe.py",video,ass],4*1024*1024);
 const info=await stat(ass);if(info.size===0)return false;
 const subtitled=join(workDir,"subtitled.mp4");
 await run("ffmpeg",["-y","-i",video,"-vf","ass="+ass.replace(/:/g,"\\:"),"-c:v","libx264","-preset","veryfast","-crf","24","-pix_fmt","yuv420p","-c:a","copy","-movflags","+faststart",subtitled],16*1024*1024);
 await writeFile(video,await readFile(subtitled));
 return true;
}
export type EditResult={filePath:string;duration:number;inputDuration:number;removedSeconds:number;subtitles:boolean;bytes:number};
export type EditOptions={removeSilence:boolean;subtitles:boolean;gifPath?:string;videoPath?:string;audioPath?:string;overlayStart?:number;overlayDuration?:number};
async function applyOverlays(video:string,workDir:string,options:EditOptions){
 if(!options.gifPath&&!options.videoPath&&!options.audioPath)return;
 const output=join(workDir,"overlays.mp4"),start=Math.max(0,options.overlayStart??0),end=start+Math.max(0.5,options.overlayDuration??8);
 const args=["-y","-i",video];let next=1;const filters:string[]=[];let videoLabel="0:v";
 if(options.gifPath){args.push("-ignore_loop","0","-i",options.gifPath);const idx=next++;filters.push("["+idx+":v]setpts=PTS-STARTPTS,scale=480:-1:force_original_aspect_ratio=decrease[gif]");filters.push("["+videoLabel+"][gif]overlay=(W-w)/2:H-h-120:enable='between(t,"+start+","+end+")'[v"+next+"]");videoLabel="v"+next;next++;}
 if(options.videoPath){args.push("-stream_loop","-1","-i",options.videoPath);const idx=next++;filters.push("["+idx+":v]setpts=PTS-STARTPTS,scale=480:-1:force_original_aspect_ratio=decrease[clip]");filters.push("["+videoLabel+"][clip]overlay=(W-w)/2:H-h-120:enable='between(t,"+start+","+end+")'[v"+next+"]");videoLabel="v"+next;next++;}
 let audioLabel="0:a";
 if(options.audioPath){args.push("-stream_loop","-1","-i",options.audioPath);const idx=next++;filters.push("["+idx+":a]atrim=duration="+(options.overlayDuration??8)+",asetpts=PTS-STARTPTS,adelay="+Math.round(start*1000)+"|"+Math.round(start*1000)+"[extra]");filters.push("[0:a][extra]amix=inputs=2:duration=first:dropout_transition=2[aout]");audioLabel="aout";}
 const graph=filters.join(";");
 args.push("-filter_complex",graph,"-map","["+videoLabel+"]","-map","["+audioLabel+"]","-c:v","libx264","-preset","veryfast","-crf","24","-pix_fmt","yuv420p","-c:a","aac","-b:a","160k","-movflags","+faststart",output);
 await run("ffmpeg",args,16*1024*1024);await writeFile(video,await readFile(output));
}
export type EditProgress=(stage:string,detail:string,percent:number)=>Promise<void>;
export async function editVideo(input:string,storageDir:string,options:EditOptions={removeSilence:true,subtitles:true},progress?:EditProgress):Promise<EditResult>{
 const id=randomUUID(),workDir=join(storageDir,"dume",id);await mkdir(workDir,{recursive:true});
 const source=join(workDir,"source.mp4"),output=join(workDir,"edited-"+id+".mp4");
 const inputBytes=await stat(input);if(inputBytes.size>500*1024*1024)throw new Error("Video exceeds the 500 MB D.U.M.-E. limit.");
 const {copyFile}=await import("node:fs/promises");await copyFile(input,source);
 const inputDuration=await durationOf(source);if(inputDuration>1800)throw new Error("For this first version, videos must be 30 minutes or shorter.");
 await progress?.("Analysing audio","Detecting long pauses in the recording.",15);
 const segments=options.removeSilence?await detectSpeechSegments(source,inputDuration):[{start:0,end:inputDuration}];
 await progress?.("Rendering edit","Cutting pauses and creating the vertical H.264 timeline.",35);
 await renderBase(source,output,segments,progress);
 if(options.gifPath||options.videoPath||options.audioPath){await progress?.("Applying overlays","Compositing the supplied GIF, video and audio overlays.",65);await applyOverlays(output,workDir,options);}
 await progress?.("Generating subtitles","Running local Whisper transcription and burning captions.",80);
 const subtitles=options.subtitles?await transcribeAndSubtitle(output,workDir):false;
 await progress?.("Finalising MP4","Validating the exported file.",95);
 const duration=await durationOf(output),bytes=(await stat(output)).size;
 await progress?.("Complete","The MP4 is ready for delivery in Discord.",100);
 return {filePath:output,duration,inputDuration,removedSeconds:Math.max(0,inputDuration-duration),subtitles,bytes};
}
