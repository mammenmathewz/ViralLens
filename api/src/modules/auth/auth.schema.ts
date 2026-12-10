import { z } from "zod";
const credentials = z.strictObject({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  password: z.string().min(8).refine(value => Buffer.byteLength(value) <= 72),
});
export const login = z.object({ body: credentials });
export const signup = z.object({ body: credentials.extend({ name: z.string().trim().min(1).max(120) }) });
export type Login = z.infer<typeof credentials>;
export type Signup = z.infer<typeof signup>["body"];
