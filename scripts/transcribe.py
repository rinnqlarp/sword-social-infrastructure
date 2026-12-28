import os, sys
from faster_whisper import WhisperModel
video, output = sys.argv[1], sys.argv[2]
model_name = os.environ.get("WHISPER_MODEL", "small")
model_dir = os.environ.get("WHISPER_MODEL_DIR", "/var/data/models/faster-whisper")
os.makedirs(model_dir, exist_ok=True)
model = WhisperModel(model_name, device="cpu", compute_type="int8", download_root=model_dir, cpu_threads=max(1, min(4, os.cpu_count() or 2)))
segments, info = model.transcribe(video, beam_size=5, vad_filter=True)
items = list(segments)
def stamp(value):
    cs=max(0,round(value*100)); h,rem=divmod(cs,360000); m,rem=divmod(rem,6000); s,cs=divmod(rem,100)
    return f"{h}:{m:02d}:{s:02d}.{cs:02d}"
def clean(value):
    return value.replace("\\","\\\\").replace("{","\\{").replace("}","\\}").replace("\n"," ")
header="""[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Dosis,68,&H00FFFFFF,&H0000FF00,&H00101010,&H80000000,-1,0,0,0,100,100,0,0,1,5,2,2,90,90,250,1
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
with open(output,"w",encoding="utf-8") as f:
    f.write(header)
    for seg in items:
        if seg.text.strip(): f.write(f"Dialogue: 0,{stamp(seg.start)},{stamp(seg.end)},Default,,0,0,0,,{{\\q2}}{clean(seg.text.strip())}\n")
print(f"Transcribed {len(items)} segments ({info.language})")
