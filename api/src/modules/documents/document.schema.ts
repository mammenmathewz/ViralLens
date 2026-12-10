import { DocumentStatus } from "@virallens/database";
import { z } from "zod";
export const target = z.object({ params: z.object({ id: z.uuid().toLowerCase() }) });
export const listing = z.object({ query: z.strictObject({
  page: z.coerce.number().int().min(1).max(1000000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(200).optional(), status: z.enum(DocumentStatus).optional(),
}) });
export const fields = z.strictObject({
  name: z.string().trim().min(1).max(200).optional(),
  allowDuplicateFilename: z.enum(["true","false"]).optional().transform(v => v === "true"),
});
export type Filters = z.infer<typeof listing>["query"];
