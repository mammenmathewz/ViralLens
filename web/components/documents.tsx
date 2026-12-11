"use client";
import { useState, useRef, useEffect } from "react";
import {
  FileUp,
  FileText,
  Upload,
  MoreHorizontal,
  Check,
  FolderOpen,
} from "lucide-react";
import { api, ApiError, feedback, maxMB, type Doc } from "../lib/api";
import { Modal } from "./modal";
type PickDoc = Pick<Doc, "id" | "name">;
type Action =
  | { kind: "delete"; doc: PickDoc }
  | { kind: "replace"; doc: PickDoc; file: File }
  | { kind: "conflict"; docs: PickDoc[]; file: File };
export function Documents({
  docs,
  selected,
  select,
  refresh,
  lifecycle,
  preview,
  loading,
  error,
}: {
  docs: Doc[];
  selected: string[] | null;
  select: (ids: string[] | null) => void;
  refresh: () => Promise<void>;
  lifecycle: (busy: boolean) => Promise<void>;
  preview: (id: string) => void;
  loading: boolean;
  error: boolean;
}) {
  const [action, setAction] = useState<Action | null>(null),
    [menu, setMenu] = useState<Doc | null>(null),
    [status, setStatus] = useState(""),
    [busy, setBusy] = useState(false),
    [drag, setDrag] = useState(false);
  const picker = useRef<HTMLInputElement>(null),
    target = useRef<PickDoc | null>(null),
    active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  function pick(doc: PickDoc | null) {
    target.current = doc;
    picker.current?.click();
  }
  function accept(file: File | undefined, doc: PickDoc | null) {
    if (!file) return;
    if (
      !file.name.toLowerCase().endsWith(".pdf") ||
      !file.size ||
      file.size > maxMB * 1024 * 1024
    ) {
      setStatus("Choose a nonempty PDF up to " + maxMB + " MB.");
      return;
    }
    if (doc) setAction({ kind: "replace", doc, file });
    else void run(file);
  }
  async function run(
    file?: File,
    doc?: PickDoc,
    method: "upload" | "delete" | "retry" = "upload",
    separate = false,
  ) {
    if (active.current) return;
    const ac = new AbortController();
    active.current = ac;
    setBusy(true);
    setAction(null);
    setMenu(null);
    setStatus(file ? "Uploading PDF…" : "Updating document…");
    const destructive = !!doc && method !== "retry";
    try {
      if (destructive) await lifecycle(true);
      if (file) {
        const body = new FormData();
        body.append("file", file);
        if (separate) body.append("allowDuplicateFilename", "true");
        const data = await api<{ document: Doc }>(
          "/documents" + (doc ? "/" + doc.id + "/replace" : ""),
          { method: doc ? "PUT" : "POST", body, signal: ac.signal },
        );
        if (doc && selected?.includes(doc.id))
          select(selected.filter((x) => x !== doc.id));
        setStatus(data.document.name + " uploaded.");
      } else if (doc) {
        await api(
          "/documents/" + doc.id + (method === "retry" ? "/retry" : ""),
          { method: method === "retry" ? "POST" : "DELETE", signal: ac.signal },
        );
        setStatus(
          method === "retry" ? "Processing queued." : "Document deleted.",
        );
      }
    } catch (e) {
      if (
        e instanceof ApiError &&
        e.code === "DOCUMENT_NAME_CONFLICT" &&
        file &&
        !doc &&
        e.details?.documents?.length
      ) {
        setAction({ kind: "conflict", file, docs: e.details.documents });
        setStatus("A document already uses this filename.");
      } else
        setStatus(
          ac.signal.aborted
            ? "Request cancelled. Check the refreshed library."
            : feedback(e) +
                (e instanceof ApiError && e.code === "DUPLICATE_DOCUMENT"
                  ? " " + (e.details?.documents?.[0]?.name || "")
                  : ""),
        );
    } finally {
      try {
        await refresh();
      } finally {
        if (destructive) await lifecycle(false);
        active.current = null;
        setBusy(false);
      }
    }
  }
  return (
    <section className="library">
      <div className="panel-title">
        <FolderOpen size={19} />
        <h2>Document library</h2>
      </div>
      <input
        aria-label="Choose PDF"
        ref={picker}
        hidden
        type="file"
        accept=".pdf,application/pdf"
        onChange={(e) => {
          accept(e.target.files?.[0], target.current);
          e.target.value = "";
        }}
      />
      <button
        className={"drop " + (drag ? "over" : "")}
        disabled={busy}
        onClick={() => pick(null)}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          if (!busy) accept(e.dataTransfer.files[0], null);
        }}
      >
        <Upload size={22} />
        <strong>Upload a PDF</strong>
        <small>Drop a file or browse · {maxMB} MB max</small>
      </button>
      <div role="status" className="feedback">
        {status}{" "}
        {busy && (
          <button onClick={() => active.current?.abort()}>
            Cancel request
          </button>
        )}
      </div>
      <h3>Search scope</h3>
      <div className="segments">
        <button aria-pressed={selected === null} onClick={() => select(null)}>
          All documents
        </button>
        <button
          aria-pressed={selected !== null}
          onClick={() => select(selected ?? [])}
        >
          Selected
        </button>
      </div>
      <div className="section-label">
        Your documents <span>{docs.length}</span>
      </div>
      {error ? (
        <button onClick={() => void refresh()}>
          Library unavailable · Retry
        </button>
      ) : loading ? (
        <p>Loading documents…</p>
      ) : !docs.length ? (
        <p className="muted">Your uploaded PDFs will appear here.</p>
      ) : (
        docs.map((doc) => (
          <div className="doc-row" key={doc.id}>
            {selected !== null ? (
              <input
                type="checkbox"
                aria-label={"Select " + doc.name}
                disabled={
                  doc.status !== "READY" ||
                  (!selected.includes(doc.id) && selected.length >= 64)
                }
                checked={selected.includes(doc.id)}
                onChange={(e) =>
                  select(
                    e.target.checked
                      ? [...selected, doc.id]
                      : selected.filter((x) => x !== doc.id),
                  )
                }
              />
            ) : (
              <FileText className="doc-icon" size={19} />
            )}
            <button
              className="doc-name"
              disabled={doc.status === "DELETING"}
              onClick={() => preview(doc.id)}
            >
              {doc.name}
              <small className={"state " + doc.status}>
                {doc.status === "READY" && <Check size={11} />}
                {
                  {
                    READY: "Ready",
                    PROCESSING: "Processing",
                    PENDING: "Queued",
                    FAILED: "Failed",
                    DELETING: "Deleting",
                  }[doc.status]
                }
              </small>
            </button>
            <button
              className="icon"
              disabled={busy}
              aria-label={"Actions for " + doc.name}
              onClick={() => setMenu(doc)}
            >
              <MoreHorizontal size={17} />
            </button>
          </div>
        ))
      )}
      {menu && (
        <Modal title={menu.name} close={() => setMenu(null)}>
          <div className="actions">
            {menu.status !== "DELETING" && (
              <>
                <button
                  onClick={() => {
                    preview(menu.id);
                    setMenu(null);
                  }}
                >
                  Preview and details
                </button>
                <button
                  onClick={() => {
                    setMenu(null);
                    pick(menu);
                  }}
                >
                  <FileUp size={16} />
                  Replace PDF
                </button>
              </>
            )}
            {menu.status === "FAILED" && (
              <button onClick={() => void run(undefined, menu, "retry")}>
                Retry ingestion
              </button>
            )}
            <button
              className="danger"
              onClick={() => {
                setAction({ kind: "delete", doc: menu });
                setMenu(null);
              }}
            >
              {menu.status === "DELETING"
                ? "Retry deletion"
                : "Delete document"}
            </button>
          </div>
        </Modal>
      )}
      {action && (
        <Modal
          title={
            action.kind === "conflict"
              ? "Filename already exists"
              : action.kind === "delete"
                ? "Delete document?"
                : "Replace document?"
          }
          close={() => setAction(null)}
        >
          {action.kind === "conflict" ? (
            <>
              <p>
                Keep both PDFs or choose which existing document to replace.
              </p>
              <div className="actions">
                {action.docs.map((d) => (
                  <button
                    key={d.id}
                    onClick={() =>
                      setAction({ kind: "replace", doc: d, file: action.file })
                    }
                  >
                    Replace {d.name}
                  </button>
                ))}
                <button
                  onClick={() =>
                    void run(action.file, undefined, "upload", true)
                  }
                >
                  Upload separately
                </button>
              </div>
            </>
          ) : (
            <>
              <p>
                The PDF “{action.doc.name}”, its indexed content and affected
                conversations will be permanently removed.
              </p>
              <button
                className="danger"
                onClick={() =>
                  void (action.kind === "delete"
                    ? run(undefined, action.doc, "delete")
                    : run(action.file, action.doc))
                }
              >
                {action.kind === "delete"
                  ? "Permanently delete"
                  : "Confirm replacement"}
              </button>
            </>
          )}
          <button onClick={() => setAction(null)}>Cancel</button>
        </Modal>
      )}
    </section>
  );
}
