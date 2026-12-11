"use client";
import { useState, useEffect, useRef } from "react";
import {
  useQuery,
  useInfiniteQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowUp,
  MessageSquare,
  FolderOpen,
  PanelLeft,
  Plus,
  LogOut,
  Trash2,
  Square,
  Layers2,
  BookOpen,
  ChevronRight,
  LibraryBig,
} from "lucide-react";
import { useSession } from "./session";
import { Brand } from "./brand";
import { Documents } from "./documents";
import { Preview } from "./preview";
import { Modal } from "./modal";
import { Answer } from "./answer";
import {
  api,
  json,
  request,
  history,
  library,
  feedback,
  ApiError,
  scope,
  maxQuestion,
  type User,
  type Conversation,
  type Message,
} from "../lib/api";
import { readChat, stages } from "../lib/stream";
export function WorkspaceGate() {
  const s = useSession(),
    router = useRouter();
  useEffect(() => {
    if (!s.loading && !s.error && !s.user) router.replace("/login");
  }, [s.loading, s.error, s.user, router]);
  if (s.error)
    return (
      <main className="waiting">
        <Brand />
        Session verification unavailable.
        <button onClick={s.refresh}>Try again</button>
      </main>
    );
  if (!s.user)
    return (
      <main className="waiting" role="status">
        <Brand />
        Verifying session…
      </main>
    );
  return <Workspace key={s.user.id} user={s.user} />;
}
function Workspace({ user }: { user: User }) {
  const path = usePathname(),
    id = path.split("/")[2] || "",
    client = useQueryClient(),
    session = useSession(),
    router = useRouter();
  const [drawer, setDrawer] = useState<"chats" | "docs" | null>(null),
    [preview, setPreview] = useState<{ id: string; page: number } | null>(null),
    [remove, setRemove] = useState<Conversation | null>(null),
    [selected, setSelected] = useState<string[] | null>(null),
    [blocked, setBlocked] = useState(false),
    [notice, setNotice] = useState(""),
    [question, setQuestion] = useState(""),
    [working, setWorking] = useState(false),
    [stage, setStage] = useState(""),
    [pending, setPending] = useState(""),
    [draft, setDraft] = useState<Message | null>(null),
    [accountBusy, setAccountBusy] = useState(false);
  const active = useRef<AbortController | null>(null),
    mounted = useRef(true),
    epoch = useRef(0),
    tail = useRef<HTMLDivElement>(null),
    composer = useRef<HTMLTextAreaElement>(null);
  const key = (name: string) => [user.id, name];
  const docs = useQuery({
    queryKey: key("documents"),
    queryFn: ({ signal }) => library(signal),
    refetchInterval: (q) =>
      q.state.data?.some((d) =>
        ["PENDING", "PROCESSING", "DELETING"].includes(d.status),
      )
        ? 2000
        : false,
  });
  const chats = useInfiniteQuery({
    queryKey: key("chats"),
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) =>
      api<{ conversations: Conversation[] }>(
        "/conversations?limit=30&page=" + pageParam,
        { signal },
      ),
    getNextPageParam: (last, pages) =>
      last.conversations.length === 30 ? pages.length + 1 : undefined,
    enabled: !blocked,
  });
  const historyKey = (cid: string) => [user.id, "history", cid];
  const loadHistory = (cid: string) => ({
    queryKey: historyKey(cid),
    queryFn: ({ signal }: { signal: AbortSignal }) => history(cid, signal),
  });
  const past = useQuery({ ...loadHistory(id), enabled: !!id && !blocked });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      epoch.current++;
      active.current?.abort();
    };
  }, []);
  function resetTurn() {
    epoch.current++;
    active.current?.abort();
    active.current = null;
    setWorking(false);
    setPending("");
    setDraft(null);
    setStage("");
  }
  function go(cid: string) {
    resetTurn();
    setQuestion("");
    setDrawer(null);
    setNotice("");
    window.history.pushState(null, "", "/workspace" + (cid ? "/" + cid : ""));
    composer.current?.focus();
  }
  useEffect(() => {
    const pop = () => {
      resetTurn();
      setQuestion("");
      setNotice("");
      setDrawer(null);
    };
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, []);
  useEffect(() => {
    if (id && past.error instanceof ApiError && past.error.status === 404) {
      resetTurn();
      client.removeQueries({ queryKey: historyKey(id), exact: true });
      window.history.replaceState(null, "", "/workspace");
      setNotice(
        "This conversation is no longer available. Its sources may have been removed.",
      );
      void client.invalidateQueries({ queryKey: key("chats") });
    }
  }, [id, past.error, client, user.id]);
  useEffect(() => {
    if (docs.data) {
      setSelected(
        (prev) =>
          prev &&
          prev.filter((i) =>
            docs.data.some((d) => d.id === i && d.status === "READY"),
          ),
      );
      setPreview((prev) =>
        prev &&
        docs.data.some((d) => d.id === prev.id && d.status !== "DELETING")
          ? prev
          : null,
      );
    }
  }, [docs.data]);
  useEffect(() => {
    tail.current?.scrollIntoView({ block: "end" });
  }, [past.data, stage, draft]);
  const refresh = async () => {
    await Promise.all(
      ["documents", "chats", "history", "document"].map((k) =>
        client.invalidateQueries({ queryKey: key(k) }),
      ),
    );
  };
  async function lifecycle(on: boolean) {
    if (on) {
      resetTurn();
      setPreview(null);
      setBlocked(true);
      await client.cancelQueries({ queryKey: [user.id] });
      client.removeQueries({ queryKey: key("history") });
      client.removeQueries({ queryKey: key("chats") });
      client.removeQueries({ queryKey: key("document") });
    } else if (mounted.current) {
      setBlocked(false);
      await refresh();
    }
  }
  const send = async () => {
    if (
      active.current ||
      blocked ||
      (id && (past.isLoading || past.isError)) ||
      !question.trim() ||
      question.length > maxQuestion
    )
      return;
    let selection;
    try {
      selection = scope(selected, docs.data || []);
    } catch {
      setNotice("Select a ready document to ask a question.");
      return;
    }
    const ac = new AbortController(),
      ticket = ++epoch.current;
    active.current = ac;
    const current = () => mounted.current && ticket === epoch.current;
    const text = question.trim(),
      before = new Set(past.data?.messages.map((m) => m.id));
    let cid = id,
      answerId = "",
      complete = false,
      interrupted = false;
    setWorking(true);
    setPending(text);
    setDraft(null);
    setNotice("");
    setStage("Connecting…");
    try {
      if (!cid) {
        const created = await api<{ conversation: Conversation }>(
          "/conversations",
          { ...json("POST", { title: text.slice(0, 120) }), signal: ac.signal },
        );
        if (!current()) return;
        cid = created.conversation.id;
        window.history.pushState(null, "", "/workspace/" + cid);
        void client.invalidateQueries({ queryKey: key("chats") });
      }
      const res = await request("/conversations/" + cid + "/messages", {
        ...json("POST", { question: text, ...selection }),
        headers: {
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        signal: ac.signal,
      });
      await readChat(res, cid, ac.signal, (p) => {
        if (!current()) return;
        if (p.event === "status") setStage(stages[p.data.stage]);
        if (p.event === "answer") {
          answerId = p.data.messageId;
          setStage("");
          setDraft({
            id: answerId,
            role: "ASSISTANT",
            content: p.data.content,
            answerStatus: p.data.answerStatus,
            citations: [],
          });
        }
        if (p.event === "citations")
          setDraft((m) => m && { ...m, citations: p.data.citations });
        if (p.event === "done") complete = true;
      });
    } catch (e) {
      if (current()) {
        interrupted =
          ac.signal.aborted ||
          !(e instanceof ApiError) ||
          ["INTERRUPTED", "NETWORK"].includes(e.code);
        setNotice(
          interrupted
            ? "Request interrupted. Checking saved history…"
            : feedback(e),
        );
        if (
          e instanceof ApiError &&
          ["SCOPE_CHANGED", "DOCUMENT_NOT_FOUND", "CONFLICT"].includes(e.code)
        ) {
          setDraft(null);
          await refresh();
        }
      }
    } finally {
      if (current()) {
        setStage("Refreshing history…");
        let saved = false;
        try {
          if (cid) {
            await client.cancelQueries({ queryKey: historyKey(cid) });
            const fresh = await client.fetchQuery({
              ...loadHistory(cid),
              staleTime: 0,
            });
            saved = !!answerId && fresh.messages.some((m) => m.id === answerId);
            if (current() && interrupted) {
              const possible = fresh.messages.some(
                (m, i) =>
                  m.role === "USER" &&
                  m.content === text &&
                  !before.has(m.id) &&
                  fresh.messages[i + 1]?.role === "ASSISTANT",
              );
              setNotice(
                saved
                  ? "Your answer was saved before disconnection."
                  : possible
                    ? "History contains a new matching turn. Review it before retrying."
                    : "Request interrupted. No confirmed answer appeared in refreshed history. Review before retrying.",
              );
            }
          }
        } catch {
          if (current())
            setNotice(
              "Could not verify saved history. Refresh before resending.",
            );
        }
        await client.invalidateQueries({ queryKey: key("chats") });
        if (current()) {
          if (complete || saved) setQuestion("");
          setPending("");
          setDraft(null);
          setWorking(false);
          setStage("");
          active.current = null;
        }
      }
    }
  };
  const list = chats.data?.pages.flatMap((p) => p.conversations) || [];
  const messages = blocked || past.isError ? [] : past.data?.messages || [];
  const nav = (
    <>
      <Brand />
      <button className="new-chat" onClick={() => go("")}>
        <Plus size={17} />
        New chat
      </button>
      <div className="section-label">Conversations</div>
      <div className="chat-list">
        {chats.isError ? (
          <button onClick={() => void chats.refetch()}>
            Retry conversation list
          </button>
        ) : chats.isLoading ? (
          <p>Loading…</p>
        ) : !list.length ? (
          <p>No conversations yet</p>
        ) : (
          list.map((c) => (
            <div
              className={"chat-row " + (id === c.id ? "chosen" : "")}
              key={c.id}
            >
              <button onClick={() => go(c.id)}>
                <MessageSquare size={15} />
                <span>{c.title}</span>
              </button>
              <button
                className="icon"
                aria-label={"Delete conversation " + c.title}
                onClick={() => setRemove(c)}
              >
                <Trash2 size={13} />
              </button>
            </div>
          ))
        )}
        {chats.hasNextPage && (
          <button
            disabled={chats.isFetchingNextPage}
            onClick={() => void chats.fetchNextPage()}
          >
            Load more
          </button>
        )}
      </div>
      <div className="account">
        <span className="avatar">{user.name.slice(0, 1).toUpperCase()}</span>
        <span>
          <strong>{user.name}</strong>
          <small>{user.email}</small>
        </span>
        <button
          className="icon"
          disabled={accountBusy}
          aria-label="Log out"
          onClick={async () => {
            setAccountBusy(true);
            resetTurn();
            try {
              await api("/auth/logout", { method: "POST" });
              session.change(null);
              router.replace("/login");
            } catch (e) {
              setNotice(feedback(e));
              setAccountBusy(false);
            }
          }}
        >
          <LogOut size={17} />
        </button>
      </div>
    </>
  );
  const libraryPanel = (
    <Documents
      docs={docs.data || []}
      selected={selected}
      select={setSelected}
      refresh={refresh}
      lifecycle={lifecycle}
      loading={docs.isLoading}
      error={docs.isError}
      preview={(id) => setPreview({ id, page: 1 })}
    />
  );
  return (
    <main className="workspace">
      <aside className="rail">{nav}</aside>
      <section className="center">
        <header className="topbar">
          <button
            className="icon mobile-only"
            aria-label="Open conversations"
            onClick={() => setDrawer("chats")}
          >
            <PanelLeft />
          </button>
          <span>Workspace</span>
          <ChevronRight size={14} />
          <strong>
            {blocked
              ? "Updating sources"
              : past.data?.conversation.title || "New chat"}
          </strong>
          <button
            className="icon library-toggle"
            aria-label="Open document library"
            onClick={() => setDrawer("docs")}
          >
            <LibraryBig />
          </button>
        </header>
        <div className="thread">
          <div className="reading">
            {blocked ? (
              <p role="status">Updating sources and history…</p>
            ) : past.isError ? (
              <p role="alert">
                History is unavailable.{" "}
                <button onClick={() => void past.refetch()}>Retry</button>
              </p>
            ) : id && past.isLoading && !pending ? (
              <p>Loading conversation…</p>
            ) : !messages.length && !pending ? (
              <div className="empty">
                <span className="empty-mark">
                  <Layers2 size={32} />
                </span>
                <h1>Ask your documents.</h1>
                <p>
                  Upload a PDF, then ask a question to find answers with page
                  references.
                </p>
                <button
                  onClick={() => {
                    if (window.matchMedia("(max-width: 1100px)").matches)
                      setDrawer("docs");
                    else
                      document
                        .querySelector<HTMLButtonElement>(".shelf .drop")
                        ?.focus();
                  }}
                >
                  <BookOpen size={15} /> Open document library
                </button>
              </div>
            ) : (
              messages.map((m) =>
                m.role === "USER" ? (
                  <div className="bubble" key={m.id}>
                    {m.content}
                  </div>
                ) : (
                  <Answer
                    key={m.id}
                    message={m}
                    open={(c) =>
                      setPreview({ id: c.documentId, page: c.pageStart })
                    }
                  />
                ),
              )
            )}
            {!blocked &&
              pending &&
              (!draft || !messages.some((m) => m.id === draft.id)) && (
                <div className="bubble">{pending}</div>
              )}
            {!blocked && draft && !messages.some((m) => m.id === draft.id) && (
              <Answer
                message={draft}
                open={(c) =>
                  setPreview({ id: c.documentId, page: c.pageStart })
                }
              />
            )}
            <div role="status" className="stage">
              {stage}
            </div>
            <div ref={tail} />
          </div>
        </div>
        <div className="compose-area">
          {notice && (
            <div role="status" className="notice">
              {notice}
            </div>
          )}
          <form
            className="composer"
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <textarea
              ref={composer}
              aria-label="Your question"
              placeholder="Ask a question about your documents…"
              rows={2}
              maxLength={maxQuestion}
              value={question}
              disabled={working || blocked}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }
              }}
            />
            <div>
              <button
                type="button"
                className="scope"
                onClick={() => setDrawer("docs")}
              >
                <FolderOpen size={15} />
                {selected === null
                  ? "All eligible documents"
                  : selected.length + " selected"}
              </button>
              {working ? (
                <button
                  type="button"
                  aria-label="Stop generation"
                  onClick={() => active.current?.abort()}
                >
                  <Square size={17} /> Stop
                </button>
              ) : (
                <button
                  className="send"
                  aria-label="Send question"
                  disabled={
                    !question.trim() ||
                    blocked ||
                    (!!id && (past.isLoading || past.isError)) ||
                    (selected !== null && !selected.length)
                  }
                >
                  <ArrowUp size={19} />
                </button>
              )}
            </div>
          </form>
          <small className="hint">
            Each question uses current sources. Restate the subject in
            follow-ups.
          </small>
        </div>
      </section>
      <aside className="shelf">{drawer !== "docs" && libraryPanel}</aside>
      {drawer && (
        <Modal
          title={drawer === "docs" ? "Documents" : "Conversations"}
          close={() => setDrawer(null)}
        >
          {drawer === "docs" ? (
            libraryPanel
          ) : (
            <div className="drawer-nav">{nav}</div>
          )}
        </Modal>
      )}
      {preview && (
        <Preview
          key={preview.id}
          {...preview}
          userId={user.id}
          close={() => setPreview(null)}
        />
      )}
      {remove && (
        <Modal title="Delete conversation?" close={() => setRemove(null)}>
          <p>
            “{remove.title}” and all its messages will be permanently removed.
          </p>
          <button
            className="danger"
            onClick={async () => {
              const target = remove.id;
              setRemove(null);
              if (target === id) go("");
              try {
                await api("/conversations/" + target, { method: "DELETE" });
                setNotice("Conversation deleted.");
              } catch (e) {
                setNotice(feedback(e));
              } finally {
                client.removeQueries({ queryKey: historyKey(target) });
                await refresh();
              }
            }}
          >
            Delete conversation
          </button>
          <button onClick={() => setRemove(null)}>Cancel</button>
        </Modal>
      )}
    </main>
  );
}
