"use client";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { api, request, feedback, type Doc } from "../lib/api";
import { Modal } from "./modal";
export function Preview({
  id,
  page,
  userId,
  close,
}: {
  id: string;
  page: number;
  userId: string;
  close: () => void;
}) {
  const [url, setUrl] = useState(""),
    [error, setError] = useState("");
  const meta = useQuery({
    queryKey: [userId, "document", id],
    queryFn: ({ signal }) =>
      api<{ document: Doc }>("/documents/" + id, { signal }),
    refetchInterval: 2000,
  });
  const accessible = meta.isSuccess && meta.data.document.status !== "DELETING";
  useEffect(() => {
    if (!accessible) return;
    const ac = new AbortController();
    let href = "";
    setUrl("");
    setError("");
    (async () => {
      const blob = await (
        await request("/documents/" + id + "/file", { signal: ac.signal })
      ).blob();
      if (!ac.signal.aborted) {
        href = URL.createObjectURL(blob);
        setUrl(href);
      }
    })().catch((e) => {
      if (!ac.signal.aborted) setError(feedback(e));
    });
    return () => {
      ac.abort();
      if (href) URL.revokeObjectURL(href);
    };
  }, [id, accessible]);
  const src = accessible && url ? url + "#page=" + page : "";
  return (
    <Modal
      wide
      title={meta.data?.document.name || "Source preview"}
      close={close}
    >
      <p>
        Page {page}
        {meta.data?.document.pageCount
          ? " of " + meta.data.document.pageCount
          : ""}
      </p>
      {meta.data?.document.ingestionNotice && (
        <p>{meta.data.document.ingestionNotice}</p>
      )}
      {src ? (
        <>
          <iframe title="Private PDF preview" src={src} />
          <a href={src} target="_blank" rel="noopener noreferrer">
            <ExternalLink size={15} /> Open PDF in a new tab
          </a>
        </>
      ) : (
        <p role="status">
          {meta.isError || meta.data?.document.status === "DELETING"
            ? "This source is unavailable."
            : error || "Loading private PDF…"}
        </p>
      )}
    </Modal>
  );
}
