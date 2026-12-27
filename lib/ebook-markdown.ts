import { formatScriptureReference, parseMarkdownBlockquote } from "@/lib/scripture-formatter";

const SCRIPTURE_REFERENCE_MARKER =
  />\s*(?:>\s*)*[—–-]\s*(?:[1-3]\s+)?[A-Z][A-Za-z]+(?:\s+[A-Za-z][A-Za-z]+){0,3}\s+\d+:\d+(?:[–-]\d+)?/;

const REFERENCE_WITH_TRAILING_PROSE =
  /^(>\s*[—–-]\s*(?:[1-3]\s+)?[A-Z][A-Za-z]+(?:\s+[A-Za-z][A-Za-z]+){0,3}\s+\d+:\d+(?:[–-]\d+)?(?:\s+\([^)]+\))?)(\s+.+)$/;

const SCRIPTURE_REFERENCE_LINE =
  /^>\s*[—–-]\s*(?:[1-3]\s+)?[A-Z][A-Za-z]+(?:\s+[A-Za-z][A-Za-z]+){0,3}\s+\d+:\d+(?:[–-]\d+)?(?:\s+\([^)]+\))?$/;
const DETACHED_TRANSLATION = /^\((?:NIV|ESV|KJV|NKJV|NASB|NLT|CSB|NRSV|RSV|AMP|MSG|CEV|GNT|NET|HCSB)\)$/i;

function normalizeMojibakeTypography(text: string): string {
  return text
    .replaceAll("â€”", "—")
    .replaceAll("â€“", "–")
    .replaceAll("â€™", "’")
    .replaceAll("â€˜", "‘")
    .replaceAll("â€œ", "“")
    .replaceAll("â€\u009d", "”")
    .replaceAll("â€¢", "•")
    .replaceAll("â€¦", "…")
    .replaceAll("Â\u00a0", " ")
    .replaceAll("Â ", " ");
}

export function normalizeEmbeddedScriptureBlockquotes(text: string): string {
  const lines = normalizeMojibakeTypography(text)
    .split("\n")
    .flatMap((line) => {
      if (!SCRIPTURE_REFERENCE_MARKER.test(line)) return [line];

      return line
        .replace(/\s+>\s+/g, "\n> ")
        .split("\n")
        .flatMap((quoteLine) => {
          const reference = quoteLine.match(REFERENCE_WITH_TRAILING_PROSE);
          return reference
            ? [reference[1], "", reference[2].trim()]
            : [quoteLine];
        });
    })
    .flatMap((line, index, allLines) => {
      if (!line.trim().startsWith(">") || index === 0) return [line];
      const previousLine = allLines[index - 1].trim();
      return previousLine && !previousLine.startsWith(">") ? ["", line] : [line];
    });

  const normalized: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (SCRIPTURE_REFERENCE_LINE.test(line.trim())) {
      let translationIndex = i + 1;
      while (translationIndex < lines.length && !lines[translationIndex].trim()) translationIndex++;
      const translation = lines[translationIndex]?.trim();
      if (translation && DETACHED_TRANSLATION.test(translation)) {
        normalized.push(`${line.trim()} ${translation}`);
        const nextLine = lines[translationIndex + 1]?.trim();
        if (nextLine && !nextLine.startsWith(">")) normalized.push("");
        i = translationIndex;
        continue;
      }
    }
    normalized.push(line);
  }

  return normalized.join("\n");
}

export function normalizeReaderParagraphMarkers(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/^[ \t]*\*{1,2}[ \t]*$/gm, "")
    .split(/(\n[ \t]*\n+)/)
    .map((part) => {
      if (part.startsWith("\n")) return part;
      const opening = /^([ \t]*)(\*+)(?=\S)/.exec(part);
      if (!opening) return part;

      const remaining = part.slice(opening[0].length);
      const matchingMarkers = (remaining.match(/\*+/g) ?? [])
        .filter((marker) => marker.length === opening[2].length).length;
      return matchingMarkers % 2 === 1 ? part : `${opening[1]}${remaining}`;
    })
    .join("");
}

export type BookPreviewBlock =
  | { kind: "prose"; text: string }
  | { kind: "scripture"; text: string; citation: string };

function cleanMarkdown(text: string): string {
  return text
    .replace(/^\s*#{1,6}\s+/, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\*{1,3}([^*]+)\*{1,3}/g, "$1")
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function splitLongProse(text: string): string[] {
  const sentences = text.split(/(?<=[.!?])\s+(?=[A-Z0-9“"'])/);
  if (
    sentences.length <= 4
    && text.length <= 520
    && !sentences.some((sentence) => /^(?:This book|In this book|Chapter\s+\d+\b)/.test(sentence))
  ) return [text];

  const paragraphs: string[] = [];
  let current: string[] = [];
  let currentLength = 0;
  for (const sentence of sentences) {
    const startsNewTopic = /^(?:This book|In this book|Chapter\s+\d+\b)/.test(sentence);
    if (current.length && (startsNewTopic || current.length >= 3 || currentLength + sentence.length > 520)) {
      paragraphs.push(current.join(" "));
      current = [];
      currentLength = 0;
    }
    current.push(sentence);
    currentLength += sentence.length;
  }
  if (current.length) paragraphs.push(current.join(" "));
  return paragraphs;
}

export function getBookPreviewBlocks(text: string): BookPreviewBlock[] {
  const chunks = normalizeEmbeddedScriptureBlockquotes(text)
    .split(/\n\s*\n/)
    .map((chunk) => chunk.trim())
    .filter(Boolean);
  const blocks: BookPreviewBlock[] = [];

  for (const chunk of chunks) {
    if (chunk.startsWith(">")) {
      const quote = parseMarkdownBlockquote(chunk);
      if (quote) {
        blocks.push({
          kind: "scripture",
          text: cleanMarkdown(quote.text),
          citation: formatScriptureReference(quote.reference, quote.translation),
        });
        continue;
      }
    }

    const prose = cleanMarkdown(chunk.replace(/^\s*>\s?/gm, ""));
    if (prose) {
      for (const paragraph of splitLongProse(prose)) {
        blocks.push({ kind: "prose", text: paragraph });
      }
    }
  }

  return blocks;
}
