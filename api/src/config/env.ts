import { config } from "dotenv";
import { fileURLToPath } from "node:url";
import { z } from "zod";

config({ path: fileURLToPath(new URL("../../../.env", import.meta.url)), quiet: true });
const seconds = { s: 1, m: 60, h: 3600, d: 86400 } as const;
const parsed = z.object({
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
}).safeParse(process.env);
if (!parsed.success) throw new Error("Invalid API configuration: " + parsed.error.issues.map(i => i.path.join(".")).join(", "));
export const env = parsed.data;
