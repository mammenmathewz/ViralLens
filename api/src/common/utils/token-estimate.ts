// Conservative multilingual estimate shared by ingestion and context assembly.
export const estimateTokens = (text: string) => Buffer.byteLength(text, "utf8");
