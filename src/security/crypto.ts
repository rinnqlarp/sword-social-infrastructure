import {createCipheriv,createDecipheriv,randomBytes,createHash,timingSafeEqual} from "node:crypto";
import {config} from "../config.js";
const key=Buffer.from(config.TOKEN_ENCRYPTION_KEY,"hex");
export function encryptSecret(value:string):string {const iv=randomBytes(12);const cipher=createCipheriv("aes-256-gcm",key,iv);const data=Buffer.concat([cipher.update(value,"utf8"),cipher.final()]);return [iv,cipher.getAuthTag(),data].map(x=>x.toString("base64url")).join(".");}
export function decryptSecret(payload:string):string {const [iv,tag,data]=payload.split(".");if(!iv||!tag||!data)throw new Error("Malformed encrypted secret");const d=createDecipheriv("aes-256-gcm",key,Buffer.from(iv,"base64url"));d.setAuthTag(Buffer.from(tag,"base64url"));return Buffer.concat([d.update(Buffer.from(data,"base64url")),d.final()]).toString("utf8");}
export const sha256=(s:string)=>createHash("sha256").update(s).digest("hex");
export function safeEqual(a:string,b:string):boolean {const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);}
export const randomState=()=>randomBytes(32).toString("base64url");