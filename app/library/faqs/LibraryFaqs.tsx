"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { z } from "zod";
import LibraryYouTubePlayer from "@/app/components/LibraryYouTubePlayer";
import { LibraryFaqCatalogSchema } from "@/lib/schemas/library-faq";

const ErrorSchema = z.object({ error: z.string() });
const PAGE_SIZE = 20;
type Faq = z.infer<typeof LibraryFaqCatalogSchema>["faqs"][number];

function formatSourceTime(seconds: number): string {
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainder = total % 60;
  return hours
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`
    : `${minutes}:${String(remainder).padStart(2, "0")}`;
}

function isResearchFaq(faq: Faq): boolean {
  return faq.answerType === "research" || faq.id.startsWith("pastoral-research-");
}

function renderAnswerLine(
  line: string,
  faq: Faq,
  key: string,
  activeVideoRef: string | null,
  onOpenVideo: (sourceRef: string) => void,
): ReactNode[] {
  const pattern = /\*\*([^*]+)\*\*|\*([^*]+)\*|\[(S\d+)\]/g;
  const nodes: ReactNode[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;
  let index = 0;
  while ((match = pattern.exec(line)) !== null) {
    if (match.index > cursor) nodes.push(line.slice(cursor, match.index));
    const nodeKey = `${key}-${index++}`;
    if (match[1]) nodes.push(<strong key={nodeKey} className="font-semibold text-slate-100">{match[1]}</strong>);
    else if (match[2]) nodes.push(<em key={nodeKey}>{match[2]}</em>);
    else {
      const sourceRef = match[3];
      const source = faq.sources.find((item) => item.ref === sourceRef);
      nodes.push(source?.kind === "video" && source.videoId
        ? (
          <button
            key={nodeKey}
            type="button"
            onClick={() => onOpenVideo(sourceRef)}
            aria-expanded={activeVideoRef === sourceRef}
            aria-label={`Open video source ${sourceRef} in this answer`}
            className="inline-flex min-h-12 min-w-12 items-center justify-center font-semibold text-amber-300 underline underline-offset-2"
          >
            {match[3]}
          </button>
        )
        : source
          ? <a key={nodeKey} href={source.href} target={source.href.startsWith("https://") ? "_blank" : undefined} rel={source.href.startsWith("https://") ? "noreferrer" : undefined} className="font-semibold text-amber-300 underline underline-offset-2">{match[3]}</a>
          : <span key={nodeKey}>{match[0]}</span>);
    }
    cursor = match.index + match[0].length;
  }
  if (cursor < line.length) nodes.push(line.slice(cursor));
  return nodes;
}

function FaqAnswer({ faq }: { faq: Faq }) {
  const [activeVideoRef, setActiveVideoRef] = useState<string | null>(null);
  const blocks = faq.answer.replace(/\r\n?/g, "\n").split(/\n{2,}/).map((block) => block.trim()).filter(Boolean);
  const openVideo = (sourceRef: string) => {
    setActiveVideoRef((current) => current === sourceRef ? null : sourceRef);
    document.getElementById(`faq-source-${faq.id}-${sourceRef}`)
      ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  };
  const renderLine = (line: string, key: string) =>
    renderAnswerLine(line, faq, key, activeVideoRef, openVideo);
  return (
    <div className="space-y-3 border-t border-slate-800 pt-4 text-sm leading-7 text-slate-300 lg:space-y-4">
      {faq.synopsis && (
        <p className="rounded-xl border border-cyan-900/60 bg-cyan-950/20 p-3 text-sm leading-relaxed text-cyan-100 lg:p-4">
          <span className="mr-2 font-semibold text-cyan-300">In brief:</span>
          {renderLine(faq.synopsis, "synopsis")}
        </p>
      )}
      {blocks.map((block, index) => {
        const lines = block.split("\n");
        const heading = lines[0].match(/^#{1,3}\s+(.+)$/);
        if (heading) {
          return (
            <div key={index} className="space-y-2 border-l-2 border-amber-400 pl-4">
              <h3 className="text-base font-bold leading-snug text-white">{renderLine(heading[1], `heading-${index}`)}</h3>
              {lines.slice(1).map((line, lineIndex) => (
                <p key={lineIndex} className="whitespace-pre-line">{renderLine(line.replace(/^[-*]\s+/, ""), `${index}-${lineIndex}`)}</p>
              ))}
            </div>
          );
        }
        const subtitle = block.match(/^\*([^*]+)\*$/);
        if (subtitle) {
          return (
            <p key={index} className="text-sm font-medium leading-relaxed text-cyan-200">
              {renderLine(subtitle[1], `subtitle-${index}`)}
            </p>
          );
        }
        if (lines.every((line) => /^[-*]\s+/.test(line))) {
          return (
            <ul key={index} className="list-disc space-y-1 pl-5 marker:text-amber-400">
              {lines.map((line, lineIndex) => (
                <li key={lineIndex}>{renderLine(line.replace(/^[-*]\s+/, ""), `${index}-${lineIndex}`)}</li>
              ))}
            </ul>
          );
        }
        return (
          <p key={index} className="whitespace-pre-line">
            {lines.map((line, lineIndex) => (
              <span key={lineIndex}>
                {lineIndex > 0 && <br />}
                {renderLine(line, `${index}-${lineIndex}`)}
              </span>
            ))}
          </p>
        );
      })}
      <div className="border-t border-slate-800 pt-3">
        <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.2em] text-slate-500">Sources</p>
        <ul className="space-y-2">
          {faq.sources.map((source) => (
            <li key={source.ref} id={`faq-source-${faq.id}-${source.ref}`}>
              {source.kind === "video" && source.videoId ? (
                <button
                  type="button"
                  onClick={() => openVideo(source.ref)}
                  aria-expanded={activeVideoRef === source.ref}
                  className="block min-h-12 w-full rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-left"
                >
                  <span className="block text-xs font-semibold text-cyan-200">
                    [{source.ref}] Watch Pastor Joshua's sermon: {source.title}
                    {source.startSeconds !== undefined
                      ? ` · ${formatSourceTime(source.startSeconds)}${source.endSeconds !== undefined
                        ? `–${formatSourceTime(source.endSeconds)}`
                        : ""}`
                      : ""}
                  </span>
                  <span className="mt-1 block text-xs font-semibold text-slate-300">
                    {activeVideoRef === source.ref ? "Close video" : "Play here"}
                  </span>
                </button>
              ) : (
                <a
                  href={source.href}
                  target={source.href.startsWith("https://") ? "_blank" : undefined}
                  rel={source.href.startsWith("https://") ? "noreferrer" : undefined}
                  className="block min-h-12 rounded-lg border border-slate-800 bg-slate-950/60 p-3"
                >
                  <span className="block text-xs font-semibold text-cyan-200">
                    [{source.ref}] {source.kind === "video" ? "Watch Pastor Joshua's sermon" : "Read book"}: {source.title}
                    {source.kind === "video" && source.startSeconds !== undefined
                      ? ` · ${formatSourceTime(source.startSeconds)}${source.endSeconds !== undefined
                        ? `–${formatSourceTime(source.endSeconds)}`
                        : ""}`
                      : ""}
                  </span>
                  {source.kind === "book" && (
                    <span className="mt-1 block text-xs leading-relaxed text-slate-400">{source.excerpt}</span>
                  )}
                </a>
              )}
              {activeVideoRef === source.ref && source.kind === "video" && source.videoId && (
                <div className="mt-2 rounded-xl border border-slate-800 bg-slate-950 p-2 lg:p-3">
                  <LibraryYouTubePlayer
                    videoId={source.videoId}
                    title={source.title}
                    startSeconds={source.startSeconds ?? 0}
                    endSeconds={source.endSeconds && source.endSeconds > (source.startSeconds ?? 0)
                      ? source.endSeconds
                      : (source.startSeconds ?? 0) + 180}
                    initialTimeSeconds={source.startSeconds ?? 0}
                    onClose={() => setActiveVideoRef(null)}
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function FaqList({ faqs }: { faqs: Faq[] }) {
  return (
    <ul className="divide-y divide-slate-800 border-y border-slate-800">
      {faqs.map((faq) => (
        <li key={faq.id} id={`pastoral-answer-${faq.id}`} className="px-1 py-2 sm:px-2">
          <details>
            <summary className="flex min-h-14 cursor-pointer items-center text-base font-semibold leading-snug text-white">
              {faq.question}
            </summary>
            <FaqAnswer faq={faq} />
          </details>
        </li>
      ))}
    </ul>
  );
}

export default function LibraryFaqs() {
  const [faqs, setFaqs] = useState<Faq[]>([]);
  const [query, setQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("");
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const requestedAnswerId = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/library/faqs", { cache: "no-store" })
      .then(async (response) => {
        const body: unknown = await response.json();
        if (!response.ok) {
          const parsed = ErrorSchema.safeParse(body);
          throw new Error(parsed.success ? parsed.data.error : `Could not load FAQs (HTTP ${response.status}).`);
        }
        const parsed = LibraryFaqCatalogSchema.safeParse(body);
        if (!parsed.success) throw new Error("The published FAQ catalog has an invalid format.");
        if (active) {
          setFaqs(parsed.data.faqs);
          const answerId = new URLSearchParams(window.location.search).get("answer");
          const requestedAnswer = parsed.data.faqs.find((faq) => faq.id === answerId);
          if (requestedAnswer) {
            requestedAnswerId.current = requestedAnswer.id;
            setQuery(requestedAnswer.question);
            setSelectedCategory(isResearchFaq(requestedAnswer) ? "" : requestedAnswer.category);
          }
        }
      })
      .catch((loadError: unknown) => {
        if (active) setError(loadError instanceof Error ? loadError.message : "Could not load published FAQs.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  const categories = useMemo(
    () => [...new Set(faqs.filter((faq) => !isResearchFaq(faq)).map((faq) => faq.category))]
      .sort((a, b) => a.localeCompare(b)),
    [faqs],
  );
  const filteredFaqs = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return [...faqs]
      .sort((left, right) => left.category.localeCompare(right.category)
        || left.question.localeCompare(right.question)
        || Date.parse(right.publishedAt) - Date.parse(left.publishedAt))
      .filter((faq) =>
      (!selectedCategory || (!isResearchFaq(faq) && faq.category === selectedCategory))
      && (!needle || `${faq.question} ${faq.synopsis ?? ""} ${faq.answer} ${faq.category}`.toLocaleLowerCase().includes(needle)),
    );
  }, [faqs, query, selectedCategory]);
  const pageCount = Math.max(1, Math.ceil(filteredFaqs.length / PAGE_SIZE));
  const pageFaqs = filteredFaqs.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const pageResearchFaqs = pageFaqs.filter(isResearchFaq);
  const pageFaqGroups = useMemo(() => {
    const groups = new Map<string, Faq[]>();
    for (const faq of pageFaqs) {
      if (isResearchFaq(faq)) continue;
      const group = groups.get(faq.category) ?? [];
      group.push(faq);
      groups.set(faq.category, group);
    }
    return [...groups.entries()];
  }, [pageFaqs]);

  useEffect(() => {
    const answerId = requestedAnswerId.current;
    if (!answerId || !pageFaqs.some((faq) => faq.id === answerId)) return;
    const item = document.getElementById(`pastoral-answer-${answerId}`);
    const answer = item?.querySelector<HTMLDetailsElement>(":scope > details");
    if (answer) answer.open = true;
    item?.scrollIntoView({ behavior: "smooth", block: "start" });
    requestedAnswerId.current = null;
  }, [pageFaqs]);
  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const faq of filteredFaqs) {
      if (isResearchFaq(faq)) continue;
      counts.set(faq.category, (counts.get(faq.category) ?? 0) + 1);
    }
    return counts;
  }, [filteredFaqs]);
  const researchCount = filteredFaqs.filter(isResearchFaq).length;

  return (
    <div className="space-y-6">
      <header className="border-b border-slate-800 pb-6">
        <p className="text-[10px] font-bold uppercase tracking-[0.25em] text-amber-400">PJDL</p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-white">Pastoral answers</h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-400">
          Read practical answers grounded in sermon teaching, with direct links to watch each source.
        </p>
        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          <label>
            <span className="sr-only">Search pastoral answers</span>
            <input
              type="search"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setPage(0);
              }}
              placeholder="Search questions and answers…"
              className="min-h-12 w-full rounded-xl border border-slate-700 bg-slate-900 px-4 text-base text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
            />
          </label>
          <label>
            <span className="sr-only">Filter by FAQ category</span>
            <select
              value={selectedCategory}
              onChange={(event) => {
                setSelectedCategory(event.target.value);
                setPage(0);
              }}
              className="min-h-12 w-full rounded-xl border border-slate-700 bg-slate-900 px-4 text-base text-white focus:border-amber-400 focus:outline-none"
            >
              <option value="">All categories</option>
              {categories.map((category) => <option key={category} value={category}>{category}</option>)}
            </select>
          </label>
        </div>
      </header>
      {error && <p role="alert" className="rounded-xl border border-rose-900 bg-rose-950/40 p-4 text-sm text-rose-200">{error}</p>}
      {loading ? (
        <p className="py-12 text-center text-sm text-slate-400">Loading pastoral answers…</p>
      ) : filteredFaqs.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-slate-700 p-10 text-center text-sm text-slate-400">
      {faqs.length ? "No published answers match those filters." : "No pastoral answers have been published yet."}
        </p>
      ) : (
        <>
        <p className="text-xs text-slate-500">
      Showing {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, filteredFaqs.length)} of {filteredFaqs.length} answers
        </p>
        <ul className="space-y-8">
          {pageFaqGroups.map(([category, categoryFaqs]) => (
            <li key={category} className="space-y-3">
              <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-800 pb-3">
                <h2 className="text-xs font-bold uppercase tracking-[0.18em] text-cyan-200">{category}</h2>
                <span className="shrink-0 text-xs font-medium text-slate-500">
                  {categoryCounts.get(category) ?? categoryFaqs.length} {(categoryCounts.get(category) ?? categoryFaqs.length) === 1 ? "answer" : "answers"}
                </span>
              </header>
              <FaqList faqs={categoryFaqs} />
            </li>
          ))}
          {pageResearchFaqs.length > 0 && (
            <li className="space-y-3">
              <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-800 pb-3">
                <h2 className="text-xs font-bold uppercase tracking-[0.18em] text-amber-300">Research answers</h2>
                <span className="shrink-0 text-xs font-medium text-slate-500">
                  {researchCount} {researchCount === 1 ? "answer" : "answers"}
                </span>
              </header>
              <FaqList faqs={pageResearchFaqs} />
            </li>
          )}
        </ul>
        <nav aria-label="Pastoral answer pages" className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setPage((current) => Math.max(0, current - 1))}
            disabled={page === 0}
            className="min-h-12 rounded-xl border border-slate-700 px-4 text-sm font-semibold text-slate-200 disabled:opacity-40"
          >
            Previous
          </button>
          <span className="text-sm text-slate-400">Page {page + 1} of {pageCount}</span>
          <button
            type="button"
            onClick={() => setPage((current) => Math.min(pageCount - 1, current + 1))}
            disabled={page + 1 >= pageCount}
            className="min-h-12 rounded-xl border border-slate-700 px-4 text-sm font-semibold text-slate-200 disabled:opacity-40"
          >
            Next
          </button>
        </nav>
        </>
      )}
    </div>
  );
}
