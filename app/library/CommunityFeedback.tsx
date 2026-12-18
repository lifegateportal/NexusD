"use client";

import { useEffect, useState, type FormEvent } from "react";
import { z } from "zod";
import {
  LibraryCommentCreatedSchema,
  LibraryFeedbackSnapshotSchema,
  LibraryLikeResultSchema,
  PublicLibraryCommunityCommentSchema,
  type CommunityResource,
} from "@/lib/schemas/library-community";

const ErrorResponseSchema = z.object({ error: z.string() }).strict();
const VISITOR_KEY = "pjdl-library-visitor";
const OWNER_KEY_PREFIX = "pjdl-comment-owner:";

async function parseResponse<T>(response: Response, schema: z.ZodType<T>, fallback: string): Promise<T> {
  let body: unknown;
  try {
    body = await response.json() as unknown;
  } catch {
    throw new Error(fallback);
  }
  if (!response.ok) {
    const error = ErrorResponseSchema.safeParse(body);
    throw new Error(error.success ? error.data.error : fallback);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new Error(fallback);
  return parsed.data;
}

function visitorId(): string {
  const saved = window.localStorage.getItem(VISITOR_KEY);
  if (saved && z.string().uuid().safeParse(saved).success) return saved;
  const created = crypto.randomUUID();
  window.localStorage.setItem(VISITOR_KEY, created);
  return created;
}

export default function CommunityFeedback({
  resource,
  light = false,
}: {
  resource: CommunityResource;
  light?: boolean;
}) {
  const [viewerId, setViewerId] = useState("");
  const [likeCount, setLikeCount] = useState(0);
  const [liked, setLiked] = useState(false);
  const [comments, setComments] = useState<z.infer<typeof PublicLibraryCommunityCommentSchema>[]>([]);
  const [ownerTokens, setOwnerTokens] = useState<Record<string, string>>({});
  const [expanded, setExpanded] = useState(false);
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editMessage, setEditMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const foreground = light ? "text-slate-800" : "text-slate-200";
  const muted = light ? "text-slate-500" : "text-slate-400";
  const field = light
    ? "border-slate-300 bg-white text-slate-900 placeholder:text-slate-500 focus:border-cyan-700"
    : "border-slate-700 bg-slate-950 text-white placeholder:text-slate-500 focus:border-cyan-400";

  useEffect(() => {
    try {
      setViewerId(visitorId());
    } catch {
      setError("Your browser could not save a viewer ID. Likes and comment deletion may not persist.");
    }
  }, []);

  useEffect(() => {
    if (!viewerId) return;
    let active = true;
    const query = new URLSearchParams({
      type: resource.type,
      id: resource.id,
      visitorId: viewerId,
    });
    fetch(`/api/library/feedback?${query}`, { cache: "no-store" })
      .then((response) => parseResponse(response, LibraryFeedbackSnapshotSchema, "Could not load community feedback."))
      .then((snapshot) => {
        if (!active) return;
        setLikeCount(snapshot.likeCount);
        setLiked(snapshot.liked);
        setComments(snapshot.comments);
        const savedTokens: Record<string, string> = {};
        for (const comment of snapshot.comments) {
          const token = window.localStorage.getItem(`${OWNER_KEY_PREFIX}${comment.id}`);
          if (token) savedTokens[comment.id] = token;
        }
        setOwnerTokens(savedTokens);
      })
      .catch((loadError: unknown) => {
        if (active) setError(loadError instanceof Error ? loadError.message : "Could not load community feedback.");
      });
    return () => { active = false; };
  }, [resource.type, resource.id, viewerId]);

  async function toggleLike() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/library/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "like", resource, visitorId: viewerId }),
      });
      const result = await parseResponse(response, LibraryLikeResultSchema, "Could not update your like.");
      setLiked(result.liked);
      setLikeCount(result.likeCount);
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : "Could not update your like.");
    } finally {
      setBusy(false);
    }
  }

  async function submitComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const website = String(new FormData(event.currentTarget).get("website") ?? "");
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/library/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "comment",
          resource,
          visitorId: viewerId,
          name: name.trim() || "Library visitor",
          message,
          website,
        }),
      });
      const result = await parseResponse(response, LibraryCommentCreatedSchema, "Could not post your comment.");
      window.localStorage.setItem(`${OWNER_KEY_PREFIX}${result.comment.id}`, result.ownerToken);
      setOwnerTokens((current) => ({ ...current, [result.comment.id]: result.ownerToken }));
      setComments((current) => [result.comment, ...current]);
      setMessage("");
      setNotice("Your comment is posted.");
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : "Could not post your comment.");
    } finally {
      setBusy(false);
    }
  }

  async function deleteComment(id: string) {
    const ownerToken = ownerTokens[id];
    if (!ownerToken || !window.confirm("Delete your comment?")) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/library/feedback", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, resource, ownerToken }),
      });
      await parseResponse(response, z.object({ ok: z.literal(true) }).strict(), "Could not delete your comment.");
      window.localStorage.removeItem(`${OWNER_KEY_PREFIX}${id}`);
      setOwnerTokens((current) => {
        const next = { ...current };
        delete next[id];
        return next;
      });
      setComments((current) => current.filter((comment) => comment.id !== id));
      setNotice("Your comment was deleted.");
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : "Could not delete your comment.");
    } finally {
      setBusy(false);
    }
  }

  function beginEdit(comment: z.infer<typeof PublicLibraryCommunityCommentSchema>) {
    setEditingCommentId(comment.id);
    setEditName(comment.name);
    setEditMessage(comment.message);
    setError("");
    setNotice("");
  }

  async function submitEdit(event: FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    const ownerToken = ownerTokens[id];
    if (!ownerToken) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/library/feedback", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id,
          resource,
          ownerToken,
          name: editName,
          message: editMessage,
        }),
      });
      const result = await parseResponse(
        response,
        z.object({ comment: PublicLibraryCommunityCommentSchema }).strict(),
        "Could not edit your comment.",
      );
      setComments((current) => current.map((comment) => comment.id === id ? result.comment : comment));
      setEditingCommentId(null);
      setNotice("Your comment was updated.");
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : "Could not edit your comment.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`space-y-3 ${foreground}`}>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!viewerId || busy}
          aria-pressed={liked}
          onClick={() => void toggleLike()}
          className={`flex min-h-12 items-center gap-2 rounded-lg border px-4 text-sm font-semibold disabled:opacity-50 ${light ? "border-slate-300" : "border-slate-700"} ${liked ? "text-rose-500" : foreground}`}
        >
          {liked ? "Liked" : "Like"} <span aria-label={`${likeCount} likes`}>{likeCount}</span>
        </button>
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((open) => !open)}
          className={`flex min-h-12 items-center rounded-lg px-4 text-sm font-semibold ${muted}`}
        >
          {expanded ? "Hide comments" : `Comments (${comments.length})`}
        </button>
      </div>

      {expanded && (
        <div className="space-y-4 pt-2">
          <form onSubmit={(event) => void submitComment(event)} className="space-y-3">
            <label className="block text-sm font-medium">
              Name
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={60}
                autoComplete="name"
                placeholder="Library visitor"
                className={`mt-1 min-h-12 w-full rounded-lg border px-3 text-base outline-none ${field}`}
              />
            </label>
            <label className="block text-sm font-medium">
              Comment
              <textarea
                required
                value={message}
                onChange={(event) => setMessage(event.target.value)}
                maxLength={1000}
                rows={3}
                className={`mt-1 w-full rounded-lg border p-3 text-base outline-none ${field}`}
              />
            </label>
            <div className="absolute -left-[10000px] h-px w-px overflow-hidden" aria-hidden="true">
              <label>Website<input name="website" tabIndex={-1} autoComplete="off" /></label>
            </div>
            <button type="submit" disabled={busy || !viewerId} className="min-h-12 rounded-lg bg-cyan-700 px-5 text-sm font-semibold text-white disabled:opacity-50">
              Post comment
            </button>
          </form>

          {error && <p role="alert" className="text-sm text-rose-500">{error}</p>}
          {notice && <p role="status" className="text-sm text-emerald-600">{notice}</p>}
          {comments.length === 0 ? (
            <p className={`text-sm ${muted}`}>No comments yet.</p>
          ) : (
            <ul className="divide-y divide-slate-700/50">
              {comments.map((comment) => (
                <li key={comment.id} className="py-3 first:pt-0">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold">{comment.name}</p>
                      <p className={`mt-0.5 text-xs ${muted}`}>{new Date(comment.createdAt).toLocaleString()}</p>
                    </div>
                    {ownerTokens[comment.id] && (
                      <div className="flex gap-2">
                        {editingCommentId !== comment.id && (
                          <button type="button" disabled={busy} onClick={() => beginEdit(comment)} className="min-h-12 px-2 text-sm font-semibold text-cyan-600">
                            Edit
                          </button>
                        )}
                        <button type="button" disabled={busy} onClick={() => void deleteComment(comment.id)} className="min-h-12 px-2 text-sm font-semibold text-rose-600">
                          Delete
                        </button>
                      </div>
                    )}
                  </div>
                  {editingCommentId === comment.id ? (
                    <form onSubmit={(event) => void submitEdit(event, comment.id)} className="mt-3 space-y-3">
                      <label className="block text-sm font-medium">
                        Name
                        <input
                          required
                          value={editName}
                          onChange={(event) => setEditName(event.target.value)}
                          maxLength={60}
                          className={`mt-1 min-h-12 w-full rounded-lg border px-3 text-base outline-none ${field}`}
                        />
                      </label>
                      <label className="block text-sm font-medium">
                        Comment
                        <textarea
                          required
                          value={editMessage}
                          onChange={(event) => setEditMessage(event.target.value)}
                          maxLength={1000}
                          rows={3}
                          className={`mt-1 w-full rounded-lg border p-3 text-base outline-none ${field}`}
                        />
                      </label>
                      <div className="flex flex-wrap gap-2">
                        <button type="submit" disabled={busy} className="min-h-12 rounded-lg bg-cyan-700 px-4 text-sm font-semibold text-white disabled:opacity-50">Save edit</button>
                        <button type="button" disabled={busy} onClick={() => setEditingCommentId(null)} className={`min-h-12 rounded-lg border px-4 text-sm font-semibold ${light ? "border-slate-300" : "border-slate-700"}`}>Cancel</button>
                      </div>
                    </form>
                  ) : (
                    <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed">{comment.message}</p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {!expanded && (error || notice) && (
        <p role={error ? "alert" : "status"} className={`text-sm ${error ? "text-rose-500" : "text-emerald-600"}`}>{error || notice}</p>
      )}
    </div>
  );
}