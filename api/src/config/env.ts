import { config } from "dotenv";
import { fileURLToPath } from "node:url";
import { z } from "zod";

config({ path: fileURLToPath(new URL("../../../.env", import.meta.url)), quiet: true });
const seconds = { s: 1, m: 60, h: 3600, d: 86400 } as const;
const integer=(min:number,max:number,fallback:number)=>z.coerce.number().int().min(min).max(max).default(fallback);
const parsed = z.object({
  CHAT_MAX_CONCURRENT:integer(1,16,2),
  RETRIEVAL_VECTOR_TOP_K:integer(1,100,20),
  RETRIEVAL_KEYWORD_TOP_K:integer(1,100,20),
  RETRIEVAL_FINAL_TOP_K:integer(1,50,6),
  RETRIEVAL_RRF_K:integer(1,1000,60),
  RETRIEVAL_MAX_CONTEXT_TOKENS:integer(32,64000,3000),
  RETRIEVAL_MAX_QUERY_LENGTH:integer(1,4000,2000),
  RETRIEVAL_MIN_SIMILARITY:z.coerce.number().min(0).max(1).default(0.55),
  OLLAMA_BASE_URL:z.url().default("http://localhost:11434").refine(s=>{
    if(!URL.canParse(s)) return false;
    const u=new URL(s);
    return ["http:","https:"].includes(u.protocol) && ["localhost","127.0.0.1","[::1]","host.docker.internal"].includes(u.hostname) && !u.username && !u.password;
  }),
  OLLAMA_CHAT_MODEL:z.string().trim().min(1).refine(s=>!/(?:-|:)cloud(?:$|:)/i.test(s)).default("qwen2.5:3b"),
  ANSWER_CONTEXT_WINDOW:integer(2048,32768,8192),
  ANSWER_MAX_OUTPUT_TOKENS:integer(64,2048,512),
  ANSWER_TEMPERATURE:z.coerce.number().min(0).max(0.5).default(0),
  OLLAMA_EMBEDDING_MODEL:z.string().trim().min(1).refine(s=>!/(?:-|:)cloud(?:$|:)/i.test(s)).default("bge-m3:latest"),
  OLLAMA_EMBEDDING_DIMENSIONS:integer(1024,1024,1024),
  OLLAMA_EMBEDDING_BATCH_SIZE:integer(1,32,8),
  OLLAMA_REQUEST_TIMEOUT_MS:integer(1,600000,120000),
  INGESTION_WORKER_ENABLED:z.enum(["true","false"]).default("true").transform(v=>v==="true"),
  INGESTION_WORKER_CONCURRENCY:integer(1,4,1),
  INGESTION_POLL_INTERVAL_MS:integer(50,60000,2000),
  INGESTION_LEASE_DURATION_MS:integer(100,600000,120000),
  INGESTION_HEARTBEAT_INTERVAL_MS:integer(10,300000,30000),
  CHUNK_TARGET_TOKENS:integer(16,4096,500),
  CHUNK_OVERLAP_TOKENS:integer(0,4095,75),
  MAX_PDF_PAGES:integer(1,2000,500),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  STORAGE_PROVIDER: z.literal("local").default("local"),
  STORAGE_LOCAL_PATH: z.string().min(1).default("./storage/documents"),
  STORAGE_TEMP_PATH: z.string().min(1).default("./storage/temporary"),
  MAX_UPLOAD_SIZE_MB: z.coerce.number().int().min(1).max(1024).default(25),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  JWT_SECRET: z.string().refine(s => Buffer.byteLength(s.trim()) >= 32),
  JWT_EXPIRES_IN: z.string().regex(/^[1-9]\d*[smhd]$/).default("1d")
    .transform(s => Number(s.slice(0,-1)) * seconds[s.slice(-1) as keyof typeof seconds])
    .pipe(z.number().int().positive().max(2147483647)),
  FRONTEND_URL: z.url({ protocol: /^https?$/ }).default("http://localhost:3000")
    .refine(s => URL.canParse(s) && new URL(s).origin === s),
}).refine(e=>e.ANSWER_CONTEXT_WINDOW-e.ANSWER_MAX_OUTPUT_TOKENS>=1536,{path:["ANSWER_CONTEXT_WINDOW"]})
  .refine(e=>e.RETRIEVAL_FINAL_TOP_K<=e.RETRIEVAL_VECTOR_TOP_K+e.RETRIEVAL_KEYWORD_TOP_K,{path:["RETRIEVAL_FINAL_TOP_K"]})
  .refine(e=>e.INGESTION_HEARTBEAT_INTERVAL_MS<e.INGESTION_LEASE_DURATION_MS,{path:["INGESTION_HEARTBEAT_INTERVAL_MS"]})
  .refine(e=>e.CHUNK_OVERLAP_TOKENS<e.CHUNK_TARGET_TOKENS,{path:["CHUNK_OVERLAP_TOKENS"]}).safeParse(process.env);
if (!parsed.success) throw new Error("Invalid API configuration: " + parsed.error.issues.map(i => i.path.join(".")).join(", "));
export const env = parsed.data;
