import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { useState } from "react";
import { Copy, FileText, ArrowUpRight } from "lucide-react";
import type { Citation, Message } from "../lib/api";
interface Tree {
  type: string;
  value?: string;
  children?: Tree[];
  data?: Record<string, unknown>;
}
export function citationPlugin(citations: Citation[]) {
  const valid = new Set(citations.map((c) => String(c.position)));
  return () => (root: Tree) => {
    function walk(node: Tree) {
      if (
        !node.children ||
        ["link", "linkReference", "code", "inlineCode"].includes(node.type)
      )
        return;
      node.children = node.children.flatMap((child) => {
        if (child.type !== "text") {
          walk(child);
          return [child];
        }
        return (child.value || "")
          .split(/(\[\d+\])/)
          .filter(Boolean)
          .map((text) =>
            valid.has(text.slice(1, -1)) && /^\[\d+\]$/.test(text)
              ? {
                  type: "referenceButton",
                  data: {
                    hName: "button",
                    hProperties: { value: text.slice(1, -1) },
                  },
                  children: [{ type: "text", value: text }],
                }
              : { type: "text", value: text },
          );
      });
    }
    walk(root);
  };
}
export function Answer({
  message,
  open,
}: {
  message: Message;
  open: (c: Citation) => void;
}) {
  const [copied, setCopied] = useState("");
  return (
    <article className="answer">
      <div className="speaker">
        <span className="mini-mark">V</span>ViralLens{" "}
        {message.answerStatus === "INSUFFICIENT_EVIDENCE" && (
          <small>Insufficient evidence</small>
        )}
      </div>
      <div className="prose">
        <Markdown
          skipHtml
          remarkPlugins={[remarkGfm, citationPlugin(message.citations)]}
          components={{
            img: () => null,
            a: ({ children }) => <span>{children}</span>,
            button: ({ value, children }) => (
              <button
                className="reference"
                onClick={() => {
                  const c = message.citations.find(
                    (c) => c.position === Number(value),
                  );
                  if (c) open(c);
                }}
              >
                {children}
              </button>
            ),
          }}
        >
          {message.content}
        </Markdown>
      </div>
      {message.citations.length > 0 && (
        <div className="sources">
          {message.citations.map((c) => (
            <button key={c.position} onClick={() => open(c)}>
              <FileText size={16} />
              <span>
                <strong>
                  [{c.position}] {c.documentName}
                </strong>
                <small>
                  Page {c.pageStart}
                  {c.pageEnd !== c.pageStart ? "–" + c.pageEnd : ""}
                </small>
                {c.excerpt && <span className="excerpt">{c.excerpt}</span>}
              </span>
              <ArrowUpRight size={15} />
            </button>
          ))}
        </div>
      )}
      <button
        className="copy"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(message.content);
            setCopied("Copied");
          } catch {
            setCopied("Copy unavailable");
          }
        }}
      >
        <Copy size={13} />
        {copied || "Copy answer"}
      </button>
    </article>
  );
}
