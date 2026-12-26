"use client";

import { useEffect, useState, type FormEvent } from "react";
import { z } from "zod";
import {
  LibraryCommunityAdminOverviewSchema,
  LibraryCommunitySettingsSchema,
  type LibraryCommunitySettings,
} from "@/lib/schemas/library-community";

const ErrorResponseSchema = z.object({ error: z.string() }).strict();
const LABEL_CLASS = "block text-sm font-medium text-slate-300";
const FIELD_CLASS = "mt-1 min-h-12 w-full rounded-lg border border-slate-700 bg-slate-950/70 px-3 text-base text-slate-100 outline-none focus:border-cyan-400";
type CommunityTab = "about" | "responses" | "support" | "inbox";
type ResponseFilter = "all" | "video" | "short" | "book" | "library";

const COMMUNITY_TABS: { id: CommunityTab; label: string }[] = [
  { id: "about", label: "About page" },
  { id: "responses", label: "Viewer responses" },
  { id: "support", label: "Contact & support" },
  { id: "inbox", label: "Inbox" },
];

const RESPONSE_FILTERS: { id: ResponseFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "video", label: "Videos" },
  { id: "short", label: "Shorts" },
  { id: "book", label: "Books" },
  { id: "library", label: "Library" },
];

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json() as unknown;
  } catch {
    throw new Error(`The community service returned an unreadable response (HTTP ${response.status}).`);
  }
}

async function requestError(response: Response, body: unknown, fallback: string): Promise<never> {
  const error = ErrorResponseSchema.safeParse(body);
  throw new Error(error.success ? error.data.error : `${fallback} (HTTP ${response.status}).`);
}

function resourceName(resource: { type: string; id: string }, titles: Record<string, string>): string {
  const kind = resource.type === "video" ? "Video"
    : resource.type === "short" ? "Short"
    : resource.type === "book" ? "Book"
    : "Library";
  const title = resource.type === "library"
    ? "Home"
    : titles[`${resource.type}/${resource.id}`] ?? resource.id;
  return `${kind} · ${title}`;
}

export default function LibraryCommunityStudio() {
  const [settings, setSettings] = useState<LibraryCommunitySettings>(LibraryCommunitySettingsSchema.parse({}));
  const [comments, setComments] = useState<z.infer<typeof LibraryCommunityAdminOverviewSchema>['comments']>([]);
  const [messages, setMessages] = useState<z.infer<typeof LibraryCommunityAdminOverviewSchema>['messages']>([]);
  const [resourceTitles, setResourceTitles] = useState<Record<string, string>>({});
  const [activeTab, setActiveTab] = useState<CommunityTab>("responses");
  const [responseFilter, setResponseFilter] = useState<ResponseFilter>("all");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function loadOverview() {
    const response = await fetch("/api/ebook/library-community", { cache: "no-store" });
    const body = await readJson(response);
    if (!response.ok) return requestError(response, body, "Could not load community content");
    const parsed = LibraryCommunityAdminOverviewSchema.safeParse(body);
    if (!parsed.success) throw new Error("The Director returned invalid community data.");
    setSettings(parsed.data.settings);
    setComments(parsed.data.comments);
    setMessages(parsed.data.messages);
    setResourceTitles(parsed.data.resourceTitles);
  }

  useEffect(() => {
    let active = true;
    void fetch("/api/ebook/library-community", { cache: "no-store" })
      .then(async (response) => {
        const body = await readJson(response);
        if (!response.ok) return requestError(response, body, "Could not load community content");
        const parsed = LibraryCommunityAdminOverviewSchema.safeParse(body);
        if (!parsed.success) throw new Error("The Director returned invalid community data.");
        if (active) {
          setSettings(parsed.data.settings);
          setComments(parsed.data.comments);
          setMessages(parsed.data.messages);
          setResourceTitles(parsed.data.resourceTitles);
        }
      })
      .catch((loadError: unknown) => {
        if (active) setError(loadError instanceof Error ? loadError.message : "Could not load community content.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  function update<K extends keyof LibraryCommunitySettings>(key: K, value: LibraryCommunitySettings[K]) {
    setSettings((current) => ({ ...current, [key]: value }));
  }

  function updateSocialLink(index: number, field: "label" | "url", value: string) {
    setSettings((current) => ({
      ...current,
      socialLinks: current.socialLinks.map((link, linkIndex) =>
        linkIndex === index ? { ...link, [field]: value } : link,
      ),
    }));
  }

  function addSocialLink() {
    if (settings.socialLinks.length >= 12) return;
    update("socialLinks", [...settings.socialLinks, { label: "", url: "" }]);
  }

  function removeSocialLink(index: number) {
    update("socialLinks", settings.socialLinks.filter((_, linkIndex) => linkIndex !== index));
  }

  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    const validated = LibraryCommunitySettingsSchema.safeParse(settings);
    if (!validated.success) {
      setError(validated.error.issues[0]?.message ?? "Check the contact and support settings.");
      setBusy(false);
      return;
    }
    try {
      const response = await fetch("/api/ebook/library-community", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(validated.data),
      });
      const body = await readJson(response);
      if (!response.ok) return await requestError(response, body, "Could not save settings");
      const parsed = LibraryCommunitySettingsSchema.safeParse(body);
      if (!parsed.success) throw new Error("The Director returned invalid settings.");
      setSettings(parsed.data);
      setNotice("Page settings saved.");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save contact and support settings.");
    } finally {
      setBusy(false);
    }
  }

  async function uploadQr(file?: File) {
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size < 1 || file.size > 5 * 1024 * 1024) {
      setError("Choose a JPEG, PNG, or WebP QR image up to 5 MB.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const formData = new FormData();
      formData.set("qrImage", file);
      const response = await fetch("/api/ebook/library-community/qr", { method: "POST", body: formData });
      const body = await readJson(response);
      if (!response.ok) return await requestError(response, body, "Could not upload the QR code");
      const parsed = LibraryCommunitySettingsSchema.safeParse(body);
      if (!parsed.success) throw new Error("The Director returned invalid settings.");
      setSettings(parsed.data);
      setNotice("Support QR code uploaded.");
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : "Could not upload the support QR code.");
    } finally {
      setBusy(false);
    }
  }

  async function runAction(action: { action: "delete-comment" | "delete-message"; id: string } | { action: "mark-message"; id: string; isRead: boolean }) {
    if (action.action === "delete-comment" && !window.confirm("Permanently delete this viewer comment? This cannot be undone.")) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/ebook/library-community", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action),
      });
      const body = await readJson(response);
      if (!response.ok) return await requestError(response, body, "Could not update community content");
      if (action.action === "mark-message") {
        const parsed = z.object({ message: LibraryCommunityAdminOverviewSchema.shape.messages.element }).strict().safeParse(body);
        if (!parsed.success) throw new Error("The Director returned an invalid message.");
        setMessages((current) => current.map((message) => message.id === parsed.data.message.id ? parsed.data.message : message));
      } else {
        const parsed = z.object({ ok: z.literal(true) }).strict().safeParse(body);
        if (!parsed.success) throw new Error("The Director returned an invalid response.");
        if (action.action === "delete-comment") setComments((current) => current.filter((comment) => comment.id !== action.id));
        if (action.action === "delete-message") setMessages((current) => current.filter((message) => message.id !== action.id));
      }
      setNotice("Community content updated.");
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : "Could not update community content.");
    } finally {
      setBusy(false);
    }
  }

  const filteredComments = comments.filter((comment) =>
    responseFilter === "all" || comment.resource.type === responseFilter,
  );
  const unreadCount = messages.filter((message) => !message.isRead).length;

  return (
    <div className="space-y-8 pb-20 lg:pb-0">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-800 pb-5">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.25em] text-cyan-300">Public library</p>
          <h2 className="mt-2 text-2xl font-bold text-white">Community</h2>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-400">Manage contact and support details, review messages, and moderate viewer comments.</p>
        </div>
        <button type="button" disabled={busy || loading} onClick={() => void loadOverview().catch((loadError: unknown) => setError(loadError instanceof Error ? loadError.message : "Could not refresh community content."))} className="min-h-12 rounded-lg border border-slate-700 px-4 text-sm font-semibold text-slate-200 disabled:opacity-50">
          Refresh
        </button>
      </header>

      {error && <p role="alert" className="rounded-lg border border-rose-800 bg-rose-950/30 p-3 text-sm text-rose-200">{error}</p>}
      {notice && <p role="status" className="rounded-lg border border-emerald-800 bg-emerald-950/20 p-3 text-sm text-emerald-200">{notice}</p>}
      {loading ? <p className="py-8 text-sm text-slate-400">Loading community inbox…</p> : (
        <>
          <div role="tablist" aria-label="Community sections" className="flex gap-2 overflow-x-auto border-b border-slate-800">
            {COMMUNITY_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`min-h-12 shrink-0 border-b-2 px-4 text-sm font-semibold ${activeTab === tab.id ? "border-cyan-400 text-cyan-200" : "border-transparent text-slate-400"}`}
              >
                {tab.label}{tab.id === "responses" ? ` (${comments.length})` : tab.id === "inbox" ? ` (${unreadCount})` : ""}
              </button>
            ))}
          </div>

          {activeTab === "about" && <section className="pb-8" role="tabpanel">
            <div className="mb-5">
              <h3 className="text-lg font-bold text-white">Public About page</h3>
              <p className="mt-1 text-sm text-slate-400">Edit the copy displayed at /library/about.</p>
            </div>
            <form onSubmit={(event) => void saveSettings(event)} className="space-y-4">
              <label className={LABEL_CLASS}>Pastor’s name<input className={FIELD_CLASS} maxLength={100} value={settings.aboutPastorName} onChange={(event) => update("aboutPastorName", event.target.value)} /></label>
              <label className={LABEL_CLASS}>About Pastor Joshua<textarea className={`${FIELD_CLASS} min-h-32 py-3`} maxLength={3000} value={settings.aboutPastorBio} onChange={(event) => update("aboutPastorBio", event.target.value)} /></label>
              <label className={LABEL_CLASS}>Eyebrow<input className={FIELD_CLASS} maxLength={80} value={settings.aboutEyebrow} onChange={(event) => update("aboutEyebrow", event.target.value)} /></label>
              <label className={LABEL_CLASS}>Page title<input className={FIELD_CLASS} maxLength={100} value={settings.aboutTitle} onChange={(event) => update("aboutTitle", event.target.value)} /></label>
              <label className={LABEL_CLASS}>Introduction<textarea className={`${FIELD_CLASS} min-h-24 py-3`} maxLength={1000} value={settings.aboutIntro} onChange={(event) => update("aboutIntro", event.target.value)} /></label>
              <label className={LABEL_CLASS}>About content<textarea className={`${FIELD_CLASS} min-h-56 py-3`} maxLength={6000} value={settings.aboutBody} onChange={(event) => update("aboutBody", event.target.value)} /></label>
              <button type="submit" disabled={busy} className="min-h-12 rounded-lg bg-cyan-700 px-5 text-sm font-bold text-white disabled:opacity-50">Save About page</button>
            </form>
          </section>}

          {activeTab === "support" && <section className="pb-8" role="tabpanel">
            <div className="mb-5">
              <h3 className="text-lg font-bold text-white">Contact & support page</h3>
              <p className="mt-1 text-sm text-slate-400">These settings power the public Connect and Contact pages. Follow Us links appear on Connect.</p>
            </div>
            <form onSubmit={(event) => void saveSettings(event)} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className={LABEL_CLASS}>Contact page title<input className={FIELD_CLASS} maxLength={100} value={settings.contactTitle} onChange={(event) => update("contactTitle", event.target.value)} /></label>
                <label className={LABEL_CLASS}>Public email (optional)<input className={FIELD_CLASS} maxLength={254} type="email" value={settings.contactEmail} onChange={(event) => update("contactEmail", event.target.value)} /></label>
              </div>
              <label className={LABEL_CLASS}>Contact introduction<textarea className={`${FIELD_CLASS} min-h-24 py-3`} maxLength={1000} value={settings.contactMessage} onChange={(event) => update("contactMessage", event.target.value)} /></label>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className={LABEL_CLASS}>Support section title<input className={FIELD_CLASS} maxLength={100} value={settings.supportTitle} onChange={(event) => update("supportTitle", event.target.value)} /></label>
                <label className={LABEL_CLASS}>Support message<textarea className={`${FIELD_CLASS} min-h-24 py-3`} maxLength={1000} value={settings.supportMessage} onChange={(event) => update("supportMessage", event.target.value)} /></label>
              </div>
              <label className={LABEL_CLASS}>Account information<textarea className={`${FIELD_CLASS} min-h-32 py-3`} maxLength={3000} placeholder="Account name, bank, account number, or payment instructions" value={settings.accountInformation} onChange={(event) => update("accountInformation", event.target.value)} /></label>
              <div className="space-y-4 border-t border-slate-800 pt-5">
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className={LABEL_CLASS}>Follow Us heading<input className={FIELD_CLASS} maxLength={100} value={settings.socialTitle} onChange={(event) => update("socialTitle", event.target.value)} /></label>
                  <label className={LABEL_CLASS}>Follow Us message<input className={FIELD_CLASS} maxLength={300} value={settings.socialMessage} onChange={(event) => update("socialMessage", event.target.value)} /></label>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h4 className="text-sm font-semibold text-slate-200">Social media links</h4>
                    <p className="mt-1 text-sm text-slate-400">Add the platform name and the public profile URL.</p>
                  </div>
                  <button
                    type="button"
                    disabled={busy || settings.socialLinks.length >= 12}
                    onClick={addSocialLink}
                    className="min-h-12 rounded-lg border border-slate-700 px-4 text-sm font-semibold text-slate-200 disabled:opacity-50"
                  >
                    Add social link
                  </button>
                </div>
                {settings.socialLinks.map((link, index) => (
                  <div key={`social-link-${index}`} className="grid gap-3 rounded-xl border border-slate-800 p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto] sm:items-end">
                    <label className={LABEL_CLASS}>
                      Platform name
                      <input className={FIELD_CLASS} maxLength={50} placeholder="Instagram" value={link.label} onChange={(event) => updateSocialLink(index, "label", event.target.value)} />
                    </label>
                    <label className={LABEL_CLASS}>
                      Profile URL
                      <input className={FIELD_CLASS} type="url" maxLength={500} placeholder="https://…" value={link.url} onChange={(event) => updateSocialLink(index, "url", event.target.value)} />
                    </label>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => removeSocialLink(index)}
                      aria-label={`Remove ${link.label || `social link ${index + 1}`}`}
                      className="min-h-12 rounded-lg border border-slate-700 px-4 text-sm font-semibold text-rose-300 disabled:opacity-50"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-4">
                <label className="flex min-h-12 cursor-pointer items-center rounded-lg border border-slate-700 px-4 text-sm font-semibold text-slate-200">
                  Upload QR image
                  <input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(event) => { void uploadQr(event.target.files?.[0]); event.target.value = ""; }} className="sr-only" />
                </label>
                {settings.supportQrUrl && (
                  <>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={settings.supportQrUrl} alt="Current support QR code" className="h-24 w-24 border border-slate-700 bg-white object-contain p-1" />
                    <button type="button" disabled={busy} onClick={() => update("supportQrUrl", null)} className="min-h-12 px-3 text-sm font-semibold text-rose-300 disabled:opacity-50">Remove QR</button>
                  </>
                )}
              </div>
              <button type="submit" disabled={busy} className="min-h-12 rounded-lg bg-cyan-700 px-5 text-sm font-bold text-white disabled:opacity-50">Save page details</button>
            </form>
          </section>}

          {activeTab === "responses" && <section className="pb-8" role="tabpanel">
            <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-lg font-bold text-white">Viewer responses</h3>
              <span className="text-sm text-slate-400">{filteredComments.length} shown · {comments.length} total</span>
            </div>
            <div aria-label="Filter viewer responses" className="mb-4 flex gap-2 overflow-x-auto">
              {RESPONSE_FILTERS.map((filter) => {
                const count = filter.id === "all"
                  ? comments.length
                  : comments.filter((comment) => comment.resource.type === filter.id).length;
                return (
                  <button
                    key={filter.id}
                    type="button"
                    aria-pressed={responseFilter === filter.id}
                    onClick={() => setResponseFilter(filter.id)}
                    className={`min-h-12 shrink-0 rounded-lg border px-4 text-sm font-semibold ${responseFilter === filter.id ? "border-cyan-500 bg-cyan-950/40 text-cyan-100" : "border-slate-700 text-slate-300"}`}
                  >
                    {filter.label} ({count})
                  </button>
                );
              })}
            </div>
            {filteredComments.length === 0 ? <p className="py-6 text-sm text-slate-400">No responses in this section yet.</p> : (
              <ul className="divide-y divide-slate-800">
                {filteredComments.map((comment) => (
                  <li key={comment.id} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-white">{comment.name}</p>
                      <p className="mt-1 text-xs font-medium text-cyan-300">{resourceName(comment.resource, resourceTitles)}</p>
                      <p className="mt-1 text-xs text-slate-500">{new Date(comment.createdAt).toLocaleString()}</p>
                      <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-300">{comment.message}</p>
                    </div>
                    <button type="button" disabled={busy} onClick={() => void runAction({ action: "delete-comment", id: comment.id, resource: comment.resource })} className="min-h-12 shrink-0 rounded-lg border border-rose-900 px-4 text-sm font-semibold text-rose-200 disabled:opacity-50">Delete comment</button>
                  </li>
                ))}
              </ul>
            )}
          </section>}

          {activeTab === "inbox" && <section role="tabpanel">
            <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-lg font-bold text-white">Contact inbox</h3>
              <span className="text-sm text-slate-400">{messages.filter((message) => !message.isRead).length} unread · {messages.length} recent</span>
            </div>
            {messages.length === 0 ? <p className="text-sm text-slate-400">No messages have been received.</p> : (
              <ul className="divide-y divide-slate-800">
                {messages.map((message) => (
                  <li key={message.id} className="py-4">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                          <h4 className="font-semibold text-white">{message.subject}</h4>
                          {!message.isRead && <span className="text-xs font-bold uppercase tracking-wide text-amber-300">Unread</span>}
                        </div>
                        <p className="mt-1 text-sm text-slate-400">{message.name} · <a className="text-cyan-300 underline underline-offset-2" href={`mailto:${message.email}`}>{message.email}</a></p>
                        <p className="mt-1 text-xs text-slate-500">{new Date(message.createdAt).toLocaleString()}</p>
                        <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-300">{message.message}</p>
                      </div>
                      <div className="flex shrink-0 flex-wrap gap-2">
                        <button type="button" disabled={busy} onClick={() => void runAction({ action: "mark-message", id: message.id, isRead: !message.isRead })} className="min-h-12 rounded-lg border border-slate-700 px-3 text-sm font-semibold text-slate-200 disabled:opacity-50">Mark {message.isRead ? "unread" : "read"}</button>
                        <button type="button" disabled={busy} onClick={() => void runAction({ action: "delete-message", id: message.id })} className="min-h-12 rounded-lg border border-rose-900 px-3 text-sm font-semibold text-rose-200 disabled:opacity-50">Delete</button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>}
        </>
      )}
    </div>
  );
}