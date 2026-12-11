import { parentPort, workerData } from "node:worker_threads";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import type {
  Block,
  Extracted,
} from "../../modules/ingestion/ingestion.types.js";

type Item = {
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
};
function layout(items: Item[]): Block[] {
  items.sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: Item[][] = [];
  for (const item of items) {
    const row = rows.at(-1);
    if (row && Math.abs(item.y - row[0].y) <= Math.max(1, item.height * 0.25))
      row.push(item);
    else rows.push([item]);
  }
  const lines = rows.map((row) => {
    row.sort((a, b) => a.x - b.x);
    const cells: { x: number; text: string }[] = [];
    let right = -Infinity;
    for (const item of row) {
      if (item.x - right > Math.max(6, item.height * 0.8))
        cells.push({ x: item.x, text: item.text });
      else if (cells.length)
        cells[cells.length - 1].text +=
          (item.x - right > 1 ? " " : "") + item.text;
      right = Math.max(right, item.x + item.width);
    }
    return { cells, y: row[0].y, h: row[0].height };
  });
  const blocks: Block[] = [];
  for (let i = 0; i < lines.length;) {
    const first = lines[i];
    let end = i + 1;
    while (
      first.cells.length >= 2 &&
      end < lines.length &&
      first.cells.length === lines[end].cells.length &&
      lines[end - 1].y - lines[end].y <= Math.max(first.h * 3, 30) &&
      first.cells.every(
        (c, k) =>
          Math.abs(c.x - lines[end].cells[k].x) <= Math.max(3, first.h / 2),
      )
    )
      end++;
    const aligned = lines.slice(i, end);
    const numericColumn = first.cells.slice(1).some((_, k) =>
      aligned.slice(1).some(row => /\d/.test(row.cells[k + 1].text)));
    if (end - i >= 2 && (numericColumn || end - i >= 3)) {
      blocks.push({
        type: "TABLE",
        lines: lines
          .slice(i, end)
          .map((row) => row.cells.map((c) => c.text).join(" | ")),
      });
      i = end;
      continue;
    }
    const uncertain = first.cells.length > 1;
    const previous = blocks.at(-1);
    const text = first.cells.map((c) => c.text).join("   ");
    if (
      previous?.type === "TEXT" &&
      !uncertain &&
      !previous.uncertain &&
      lines[i - 1].y - first.y < 1.65 * first.h
    )
      previous.lines.push(text);
    else blocks.push({ type: "TEXT", lines: [text], uncertain });
    i++;
  }
  return blocks;
}

async function extract(bytes: Uint8Array, limit: number): Promise<Extracted> {
  const task = getDocument({
    data: bytes,
    disableFontFace: true,
    useSystemFonts: false,
    useWorkerFetch: false,
    useWasm: false,
    stopAtErrors: true,
    verbosity: 0,
    enableXfa: false,
  });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > limit) throw new Error("PDF_PAGE_LIMIT");
    const pages: Block[][] = [],
      emptyPages: number[] = [];
    let chars = 0,
      count = 0;
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const reader = page.streamTextContent().getReader();
      const items: Item[] = [];
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          for (const item of value.items) {
            if (!("str" in item)) continue;
            const text = item.str.replaceAll("\u0000", "").trim();
            chars += text.length;
            if (++count > 200000 || chars > 2000000 || items.length >= 25000)
              throw new Error("PDF_RESOURCE_LIMIT");
            if (text)
              items.push({
                text,
                x: item.transform[4],
                y: item.transform[5],
                width: item.width,
                height: Math.max(1, item.height),
              });
          }
        }
        pages.push(layout(items));
        if (!items.length) emptyPages.push(n);
      } finally {
        reader.releaseLock();
        page.cleanup();
      }
    }
    if (emptyPages.length === pages.length)
      throw new Error("PDF_NO_TEXT_OCR_REQUIRED");
    return { pages, emptyPages };
  } finally {
    await task.destroy();
  }
}
if (parentPort) {
  const port = parentPort;
  extract(workerData.bytes, workerData.limit).then(
    (result) => port.postMessage({ result }),
    (error) => {
      const allowed = [
        "PDF_PAGE_LIMIT",
        "PDF_RESOURCE_LIMIT",
        "PDF_NO_TEXT_OCR_REQUIRED",
      ];
      port.postMessage({
        code:
          error.name === "PasswordException"
            ? "PDF_ENCRYPTED"
            : allowed.includes(error.message)
              ? error.message
              : "PDF_INVALID",
      });
    },
  );
}
