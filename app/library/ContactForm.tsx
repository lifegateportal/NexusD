"use client";

import { useState, type FormEvent } from "react";
import { z } from "zod";
import { PublicContactInputSchema } from "@/lib/schemas/library-community";

const ErrorResponseSchema = z.object({ error: z.string() }).strict();
const SuccessResponseSchema = z.object({ ok: z.literal(true) }).strict();

export default function ContactForm({ light = false }: { light?: boolean }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const inputClass = `mt-1 min-h-12 w-full rounded-lg border px-3 text-base outline-none focus:border-cyan-600 ${light ? "border-slate-300 bg-white text-slate-900" : "border-slate-700 bg-slate-950 text-white"}`;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const website = String(new FormData(event.currentTarget).get("website") ?? "");
    setBusy(true);
    setError("");
    setSent(false);
    const input = PublicContactInputSchema.safeParse({ name, email, subject, message, website });
    if (!input.success) {
      setError(input.error.issues[0]?.message ?? "Check the message details and try again.");
      setBusy(false);
      return;
    }
    try {
      const response = await fetch("/api/library/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "contact", ...input.data }),
      });
      const body: unknown = await response.json();
      if (!response.ok) {
        const parsedError = ErrorResponseSchema.safeParse(body);
        throw new Error(parsedError.success ? parsedError.data.error : "Could not send your message.");
      }
      if (!SuccessResponseSchema.safeParse(body).success) throw new Error("The library returned an invalid response.");
      setName("");
      setEmail("");
      setSubject("");
      setMessage("");
      setSent(true);
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : "Could not send your message.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="max-w-2xl space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block text-sm font-semibold">
          Name
          <input required maxLength={100} autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} className={inputClass} />
        </label>
        <label className="block text-sm font-semibold">
          Email
          <input required type="email" maxLength={254} autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} className={inputClass} />
        </label>
      </div>
      <label className="block text-sm font-semibold">
        Subject
        <input required maxLength={120} value={subject} onChange={(event) => setSubject(event.target.value)} className={inputClass} />
      </label>
      <label className="block text-sm font-semibold">
        Message
        <textarea required maxLength={4000} rows={6} value={message} onChange={(event) => setMessage(event.target.value)} className={`mt-1 w-full rounded-lg border p-3 text-base outline-none focus:border-cyan-600 ${light ? "border-slate-300 bg-white text-slate-900" : "border-slate-700 bg-slate-950 text-white"}`} />
      </label>
      <div className="absolute -left-[10000px] h-px w-px overflow-hidden" aria-hidden="true">
        <label>Website<input name="website" tabIndex={-1} autoComplete="off" /></label>
      </div>
      <button type="submit" disabled={busy} className="min-h-12 rounded-lg bg-cyan-700 px-6 text-sm font-bold text-white disabled:opacity-50">
        {busy ? "Sending…" : "Send message"}
      </button>
      {error && <p role="alert" className="text-sm text-rose-500">{error}</p>}
      {sent && <p role="status" className="text-sm font-medium text-emerald-600">Your message has been sent.</p>}
    </form>
  );
}