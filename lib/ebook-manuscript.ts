import { z } from "zod";

const MAX_MANUSCRIPT_CHARS = 2_000_000;
const MAX_DOCX_BYTES = 25_000_000;
const WORD_NAMESPACE = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const BIBLE_BOOK_NAME_SOURCE = "(?:[1-3]\\s+)?(?:genesis|exodus|leviticus|numbers|deuteronomy|joshua|judges|ruth|samuel|kings|chronicles|ezra|nehemiah|esther|job|psalms?|proverbs?|ecclesiastes|song of solomon|song of songs|isaiah|jeremiah|lamentations|ezekiel|daniel|hosea|joel|amos|obadiah|jonah|micah|nahum|habakkuk|zephaniah|haggai|zechariah|malachi|matthew|mark|luke|john|acts|romans|corinthians|galatians|ephesians|philippians|colossians|thessalonians|timothy|titus|philemon|hebrews|james|peter|jude|revelation)";
const INLINE_SCRIPTURE_QUOTE_RE = new RegExp(
  `(["“])([^"”\\n]{3,})["”]\\s*(?:[—–-]\\s*)?(${BIBLE_BOOK_NAME_SOURCE}\\s+\\d+:\\d+(?:[-–]\\d+)?)(?:\\s*\\(([^)]+)\\))?`,
  "gi",
);

const MarkdownTableSchema = z.object({
  headers: z.array(z.string()).min(1).max(30),
  rows: z.array(z.array(z.string()).max(30)).max(500),
  endIndex: z.number().int().nonnegative(),
}).strict();

export type MarkdownTableBlock = z.infer<typeof MarkdownTableSchema>;

const SourceBlockSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("paragraph"),
    text: z.string().min(1).max(MAX_MANUSCRIPT_CHARS),
  }).strict(),
  z.object({
    kind: z.literal("heading"),
    text: z.string().trim().min(1).max(200),
    role: z.enum(["book-title", "subtitle", "chapter", "section", "minor-heading"]),
    number: z.number().int().positive().optional(),
  }).strict(),
  z.object({
    kind: z.literal("quote"),
    text: z.string().trim().min(1).max(MAX_MANUSCRIPT_CHARS),
  }).strict(),
  z.object({
    kind: z.literal("table"),
    rows: z.array(z.array(z.string().max(MAX_MANUSCRIPT_CHARS)).min(1).max(30)).min(1).max(500),
  }).strict(),
]);

type SourceBlock = z.infer<typeof SourceBlockSchema>;
type MatterHeading =
  | { scope: "chapter"; kind: "keyTakeaways" | "reflectionQuestions" }
  | { scope: "front"; kind: "preface" | "introduction" | "conclusion" | "aboutAuthor" | "resourcesList" | "additional" }
  | { scope: "back"; kind: "scriptureIndex" | "glossary" | "readingGroupGuide" | "recommendedResources" | "additional" }
  | { scope: "auto"; kind: "additional" };

const ImportedFrontMatterSchema = z.object({
  preface: z.string().max(MAX_MANUSCRIPT_CHARS),
  introduction: z.string().max(MAX_MANUSCRIPT_CHARS),
  conclusion: z.string().max(MAX_MANUSCRIPT_CHARS),
  aboutAuthor: z.string().max(MAX_MANUSCRIPT_CHARS).nullable(),
  resourcesList: z.array(z.string().max(MAX_MANUSCRIPT_CHARS)).max(500),
  scriptureIndex: z.array(z.string().max(200)).max(500),
  additionalSections: z.array(z.object({
    title: z.string().trim().min(1).max(200),
    content: z.string().max(MAX_MANUSCRIPT_CHARS),
  }).strict()).max(100),
}).strict();

const ImportedBackMatterSchema = z.object({
  scriptureIndex: z.array(z.object({
    reference: z.string().min(1).max(200),
    translation: z.string().max(100),
    chapters: z.array(z.number().int().positive()).max(100),
  }).strict()).max(500),
  glossary: z.array(z.object({
    term: z.string().min(1).max(200),
    definition: z.string().max(MAX_MANUSCRIPT_CHARS),
    firstAppearance: z.string().max(200),
  }).strict()).max(500),
  readingGroupGuide: z.array(z.object({
    chapterNumber: z.number().int().nonnegative(),
    chapterTitle: z.string().max(200),
    questions: z.array(z.string().max(MAX_MANUSCRIPT_CHARS)).max(500),
  }).strict()).max(100),
  recommendedResources: z.array(z.string().max(MAX_MANUSCRIPT_CHARS)).max(500),
  additionalSections: z.array(z.object({
    title: z.string().trim().min(1).max(200),
    content: z.string().max(MAX_MANUSCRIPT_CHARS),
  }).strict()).max(100),
}).strict();

const ImportedManuscriptSchema = z.object({
  bookTitle: z.string().trim().min(1).max(200),
  subtitle: z.string().trim().max(200),
  frontMatter: ImportedFrontMatterSchema,
  backMatter: ImportedBackMatterSchema,
  chapters: z.array(z.object({
    number: z.number().int().positive(),
    title: z.string().trim().min(1).max(200),
    intro: z.string().max(MAX_MANUSCRIPT_CHARS),
    keyTakeaways: z.array(z.string().max(MAX_MANUSCRIPT_CHARS)).max(500),
    reflectionQuestions: z.array(z.string().max(MAX_MANUSCRIPT_CHARS)).max(500),
    sections: z.array(z.object({
      heading: z.string().trim().min(1).max(200),
      body: z.string().max(MAX_MANUSCRIPT_CHARS),
    }).strict()).min(1).max(500),
  }).strict()).min(1).max(100),
}).strict();

export type ImportedManuscript = z.infer<typeof ImportedManuscriptSchema>;
export type ManuscriptParseOptions = { singleChapter?: boolean };

const PlainTextImportSchema = z.object({
  text: z.string().trim().min(1).max(MAX_MANUSCRIPT_CHARS),
  fallbackTitle: z.string().trim().min(1).max(200).default("Imported Manuscript"),
}).strict();

const DocxFileSchema = z.object({
  name: z.string().trim().min(1).max(255).regex(/\.docx$/i),
  size: z.number().int().positive().max(MAX_DOCX_BYTES),
}).strict();

function splitMarkdownRow(line: string): string[] | null {
  if (!line.includes("|")) return null;
  const cells: string[] = [];
  let cell = "";
  let escaped = false;

  for (const character of line.trim()) {
    if (escaped) {
      cell += character;
      escaped = false;
    } else if (character === "\\") {
      escaped = true;
    } else if (character === "|") {
      cells.push(cell.trim());
      cell = "";
    } else {
      cell += character;
    }
  }
  if (escaped) cell += "\\";
  cells.push(cell.trim());

  if (cells[0] === "") cells.shift();
  if (cells.at(-1) === "") cells.pop();
  return cells.length > 1 ? cells : null;
}

function isMarkdownTableSeparator(line: string, columnCount: number): boolean {
  const cells = splitMarkdownRow(line);
  return Boolean(
    cells
    && cells.length === columnCount
    && cells.every((cell) => /^:?-{3,}:?$/.test(cell)),
  );
}

export function parseMarkdownTableBlock(lines: string[], startIndex: number): MarkdownTableBlock | null {
  const headers = splitMarkdownRow(lines[startIndex] ?? "");
  const separator = lines[startIndex + 1];
  if (!headers || !separator || !isMarkdownTableSeparator(separator, headers.length)) return null;

  const rows: string[][] = [];
  let endIndex = startIndex + 2;
  while (endIndex < lines.length) {
    const row = splitMarkdownRow(lines[endIndex]);
    if (!row) break;
    rows.push(Array.from({ length: headers.length }, (_, index) => row[index] ?? ""));
    endIndex++;
  }

  return MarkdownTableSchema.parse({ headers, rows, endIndex });
}

export function markdownTableFromRows(rows: string[][]): string {
  const parsedRows = z.array(z.array(z.string().max(MAX_MANUSCRIPT_CHARS)).min(1).max(30)).min(1).max(500).parse(rows);
  const columnCount = Math.max(...parsedRows.map((row) => row.length));
  const normalizeCell = (cell: string) => cell.replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|").trim();
  const formatRow = (row: string[]) =>
    `| ${Array.from({ length: columnCount }, (_, index) => normalizeCell(row[index] ?? "")).join(" | ")} |`;

  return [
    formatRow(parsedRows[0]),
    `| ${Array.from({ length: columnCount }, () => "---").join(" | ")} |`,
    ...parsedRows.slice(1).map(formatRow),
  ].join("\n");
}

function normalizeChapterLabel(text: string): { number?: number; title: string } | null {
  const match = /^chapter\s+(\d+)\s*[:.\-–—]?\s+(.+)$/i.exec(text.trim());
  if (!match || match[2].trim().length > 200) return null;
  return { number: Number(match[1]), title: match[2].trim() };
}

function isScriptureReferenceLine(text: string): boolean {
  return /^(?:[—–-]\s*)?(?:[1-3]\s+)?[\p{Lu}][\p{L}.'’]*(?:\s+[\p{Lu}][\p{L}.'’]*){0,3}\s+\d+:\d+(?:[-–]\d+)?(?:\s*(?:\([^)]+\)|[A-Z]{2,10}))?[.]?$/u.test(text.trim());
}

function isTitleCaseHeading(text: string): boolean {
  const heading = text.replace(/^\d+\.\s*/, "").trim();
  if (!heading || /[.!?]$/.test(heading) || heading.length > 110) return false;
  const words = heading.match(/[\p{L}\p{N}][\p{L}\p{N}'’.-]*/gu) ?? [];
  if (words.length < 2 || words.length > 12) return false;
  const smallWords = new Set(["a", "an", "and", "as", "at", "by", "for", "from", "in", "into", "of", "on", "or", "the", "to", "with"]);
  return words.every((word, index) => (
    (index > 0 && smallWords.has(word.toLowerCase()))
    || /^[\p{Lu}\p{N}]/u.test(word)
  ));
}

function parseCollapsedComparisonTable(lines: string[], startIndex: number): { rows: string[][]; endIndex: number } | null {
  const headerNames = lines.slice(startIndex, startIndex + 3).map((line) => line.trim().toLowerCase());
  if (
    headerNames[0] !== "standard"
    || headerNames[1] !== "core principle"
    || headerNames[2] !== "what it means in practice"
  ) return null;

  const rowLabel = /^(?:the\s+)?[\p{Lu}][\p{L}\p{N}'’.-]*(?:\s+[\p{Lu}][\p{L}\p{N}'’.-]*){0,5}\s+rule$/iu;
  const rows = [["Standard", "Core Principle", "What It Means in Practice"]];
  let cursor = startIndex + 3;

  while (rowLabel.test(lines[cursor]?.trim() ?? "")) {
    const label = lines[cursor].trim();
    const principle = lines[cursor + 1]?.trim();
    const practice = lines[cursor + 2]?.trim();
    if (!principle || !practice || /^(?:#{1,6}\s+)?\S{1,40}$/.test(principle)) break;
    rows.push([label, principle, practice]);
    cursor += 3;
  }

  return rows.length >= 2 ? { rows, endIndex: cursor } : null;
}

function classifyMatterHeading(text: string): MatterHeading | null {
  const key = text
    .replace(/^#{1,6}\s+/, "")
    .replace(/^\d+[.)]\s+/, "")
    .trim()
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/&/g, "and")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/^(?:chapter\s+\d+\s+)|(?:\s+(?:for\s+)?chapter\s+\d+)$/g, "")
    .trim();

  if (/^(?:chapter )?(?:key takeaways?|takeaways|key points|main takeaways)$/.test(key)) {
    return { scope: "chapter", kind: "keyTakeaways" };
  }
  if (/^(?:chapter )?(?:reflection questions?|questions for reflection|questions to reflect on|discussion questions?|study questions?)$/.test(key)) {
    return { scope: "chapter", kind: "reflectionQuestions" };
  }
  if (/^(?:introduction|intro)(?:\s|$)/.test(key)) return { scope: "front", kind: "introduction" };
  if (/^(?:conclusion|closing remarks?)(?:\s|$)/.test(key)) return { scope: "front", kind: "conclusion" };
  if (/^preface(?:\s|$)/.test(key)) return { scope: "front", kind: "preface" };
  if (/^about (?:the )?author(?:\s|$)/.test(key)) return { scope: "front", kind: "aboutAuthor" };
  if (/^(?:resources|resource list|resources list)$/.test(key)) return { scope: "front", kind: "resourcesList" };
  if (/^(?:recommended resources?|further reading)(?:\s|$)/.test(key)) return { scope: "back", kind: "recommendedResources" };
  if (/^(?:glossary|glossary of terms)(?:\s|$)/.test(key)) return { scope: "back", kind: "glossary" };
  if (/^(?:scripture index|index of scriptures?|scriptures index)(?:\s|$)/.test(key)) return { scope: "back", kind: "scriptureIndex" };
  if (/^(?:reading group guide|study guide|discussion guide)(?:\s|$)/.test(key)) return { scope: "back", kind: "readingGroupGuide" };
  if (/^(?:appendix|appendices|bibliography|references|works cited|notes|endnotes|index|sources)(?:\s|$)/.test(key)) {
    return { scope: "back", kind: "additional" };
  }
  if (/^(?:foreword|dedication|acknowledgments|acknowledgements|copyright)(?:\s|$)/.test(key)) {
    return { scope: "auto", kind: "additional" };
  }
  return null;
}

function isRecognizedMatterHeading(text: string): boolean {
  return classifyMatterHeading(text) !== null;
}

function cleanListItem(text: string): string {
  return text.trim()
    .replace(/^#{1,6}\s+/, "")
    .replace(/^(?:[-*•]|\d+[.)])\s+/, "")
    .trim();
}

function contentLines(parts: string[]): string[] {
  return parts.flatMap((part) => part.split(/\n+/)).map(cleanListItem).filter(Boolean);
}

function parseGlossaryEntries(parts: string[]) {
  const entries: Array<{ term: string; definition: string; firstAppearance: string }> = [];
  const unparsed: string[] = [];
  for (const line of contentLines(parts)) {
    const pair = /^(.{1,200}?)\s*(?::|[—–-]\s+)\s*(.+)$/.exec(line);
    if (!pair) {
      unparsed.push(line);
      continue;
    }
    entries.push({ term: pair[1].trim(), definition: pair[2].trim(), firstAppearance: "" });
  }
  return { entries, unparsed };
}

function parseScriptureIndex(parts: string[]) {
  const entries: Array<{ reference: string; translation: string; chapters: number[] }> = [];
  const unparsed: string[] = [];
  for (const line of contentLines(parts)) {
    const match = /^(?:[—–-]\s*)?((?:[1-3]\s+)?[\p{Lu}][\p{L}.'’]*(?:\s+[\p{Lu}][\p{L}.'’]*){0,3}\s+\d+:\d+(?:[-–]\d+)?)(?:\s*(?:\(([^)]+)\)|[—–-]\s*([A-Z]{2,10})|([A-Z]{2,10})))?$/u.exec(line);
    if (!match) {
      unparsed.push(line);
      continue;
    }
    entries.push({
      reference: match[1].trim(),
      translation: match[2]?.trim() ?? match[3]?.trim() ?? match[4]?.trim() ?? "",
      chapters: [],
    });
  }
  return { entries, unparsed };
}

function parseReadingGroupGuide(parts: string[], chapters: Array<{ number: number; title: string }>) {
  const guide: Array<{ chapterNumber: number; chapterTitle: string; questions: string[] }> = [];
  let current: (typeof guide)[number] | null = null;
  for (const rawLine of parts.flatMap((part) => part.split(/\n+/)).map((line) => line.trim()).filter(Boolean)) {
    const line = rawLine.replace(/^#{1,6}\s+/, "");
    const chapterHeading = /^chapter\s+(\d+)\s*[:.\-–—]?\s*(.*)$/i.exec(line)
      ?? /^(\d+)[.)]\s+chapter\s+(.+)$/i.exec(line);
    if (chapterHeading) {
      const chapterNumber = Number(chapterHeading[1]);
      const chapterTitle = chapterHeading[2]?.trim()
        || chapters.find((chapter) => chapter.number === chapterNumber)?.title
        || "";
      current = { chapterNumber, chapterTitle, questions: [] };
      guide.push(current);
      continue;
    }
    if (!current) {
      current = {
        chapterNumber: chapters[0]?.number ?? 1,
        chapterTitle: chapters[0]?.title ?? "General",
        questions: [],
      };
      guide.push(current);
    }
    current.questions.push(cleanListItem(line));
  }
  return guide.filter((chapter) => chapter.questions.length > 0);
}

export function normalizeOrderedListParagraphs(text: string): string {
  const itemPattern = /^([ \t]*)(\d+)([.)])([ \t]+)([\s\S]*)$/;
  const lines = text.replace(/\r\n?/g, "\n").split("\n").map((line) =>
    line.replace(
      /^([ \t]*)(\*+)(\d+[.)][ \t]+)([^\n]*)$/,
      (_match, indent: string, emphasis: string, marker: string, content: string) => {
        const closingEmphasis = content.match(/(\*+)([ \t]*)$/);
        if (closingEmphasis?.[1].length === emphasis.length) {
          return `${indent}${marker}${emphasis}${content.slice(0, -closingEmphasis[0].length)}${emphasis}${closingEmphasis[2]}`;
        }
        return `${indent}${marker}${content}`;
      },
    ),
  );
  const withoutListSeparators = lines.filter((line, index) => {
    if (!/^[ \t]*\*+[ \t]*$/.test(line)) return true;
    const previous = lines.slice(0, index).reverse().find((candidate) => candidate.trim());
    const next = lines.slice(index + 1).find((candidate) => candidate.trim());
    return !(previous && itemPattern.test(previous)) && !(next && itemPattern.test(next));
  });
  const normalized: string[] = [];

  for (let index = 0; index < withoutListSeparators.length;) {
    const firstMatch = itemPattern.exec(withoutListSeparators[index]);
    if (!firstMatch) {
      normalized.push(withoutListSeparators[index]);
      index++;
      continue;
    }

    const items: Array<{ line: string; match: RegExpExecArray }> = [
      { line: withoutListSeparators[index], match: firstMatch },
    ];
    let candidateIndex = index + 1;
    while (candidateIndex < withoutListSeparators.length) {
      let itemIndex = candidateIndex;
      while (itemIndex < withoutListSeparators.length && !withoutListSeparators[itemIndex].trim()) itemIndex++;
      const match = itemPattern.exec(withoutListSeparators[itemIndex] ?? "");
      if (!match || match[1] !== firstMatch[1]) break;
      items.push({ line: withoutListSeparators[itemIndex], match });
      candidateIndex = itemIndex + 1;
    }

    if (items.length === 1) {
      normalized.push(items[0].line);
      index++;
      continue;
    }

    const start = Number(firstMatch[2]);
    const alreadySequential = items.every(({ match }, itemIndex) => Number(match[2]) === start + itemIndex);
    normalized.push(...items.map(({ match }, itemIndex) => {
      const number = alreadySequential ? Number(match[2]) : itemIndex + 1;
      return `${match[1]}${number}${match[3]}${match[4]}${match[5]}`;
    }));
    index = candidateIndex;
  }

  return normalized.join("\n");
}

function normalizeImportedBody(parts: string[]): string {
  const body = parts.map((part) => {
    const lines = part.split("\n");
    const table = parseMarkdownTableBlock(lines, 0);
    if ((table && table.endIndex === lines.length) || part.trim().startsWith(">")) return part;

    INLINE_SCRIPTURE_QUOTE_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    let cursor = 0;
    const paragraphs: string[] = [];
    while ((match = INLINE_SCRIPTURE_QUOTE_RE.exec(part))) {
      const lead = part.slice(cursor, match.index).trim();
      if (lead) paragraphs.push(`${lead.replace(/[,:;]\s*$/, "")}:`);
      const translation = match[4]?.trim();
      paragraphs.push(`> ${match[2].trim()}\n> — ${match[3].trim()}${translation ? ` (${translation})` : ""}`);
      cursor = match.index + match[0].length;
    }

    if (paragraphs.length === 0) return part;
    const trailing = part.slice(cursor).replace(/^\s*[,.;!?]\s*/, "").trim();
    if (trailing) paragraphs.push(trailing);
    return paragraphs.join("\n\n");
  }).join("\n\n").trim();
  return normalizeOrderedListParagraphs(body);
}

function headingBlock(text: string, role: "book-title" | "subtitle" | "chapter" | "section" | "minor-heading"): SourceBlock {
  const chapter = normalizeChapterLabel(text);
  return SourceBlockSchema.parse({
    kind: "heading",
    text: chapter?.title ?? text.replace(/^#{1,6}\s+/, "").trim(),
    role: chapter ? "chapter" : role,
    ...(chapter?.number ? { number: chapter.number } : {}),
  });
}

function parseTabSeparatedTable(lines: string[], startIndex: number): { rows: string[][]; endIndex: number } | null {
  if (!lines[startIndex]?.includes("\t")) return null;
  const rows: string[][] = [];
  let endIndex = startIndex;
  while (endIndex < lines.length && lines[endIndex].includes("\t")) {
    rows.push(lines[endIndex].split("\t").map((cell) => cell.trim()));
    endIndex++;
  }
  const columnCount = Math.max(...rows.map((row) => row.length));
  if (rows.length < 2 || columnCount < 2) return null;
  return {
    rows: rows.map((row) => Array.from({ length: columnCount }, (_, index) => row[index] ?? "")),
    endIndex,
  };
}

function toPlainTextBlocks(text: string): SourceBlock[] {
  const expandedLines = text
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .split("\n")
    .flatMap((line) => {
      if (
        !line.trim()
        || line.includes("\t")
        || line.trim().startsWith("|")
        || line.trim().startsWith(">")
        || /^[-*•]\s/.test(line.trim())
      ) return [line];
      return line
        .replace(/([a-z])([A-Z])/g, "$1\n$2")
        .replace(/([.!?]["'”’)]?)(?=\d+\.\s+[A-Z])/g, "$1\n")
        .replace(/([.!?]["'”’)]?)(?=[A-Z])/g, "$1\n")
        .split("\n");
    });

  const blocks: SourceBlock[] = [];
  let proseLines: string[] = [];
  const flushProse = () => {
    const value = proseLines.map((line) => line.trim()).filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
    if (value) blocks.push(SourceBlockSchema.parse({ kind: "paragraph", text: value }));
    proseLines = [];
  };

  for (let index = 0; index < expandedLines.length;) {
    const line = expandedLines[index].trim();
    if (!line) {
      flushProse();
      index++;
      continue;
    }

    if (line.startsWith(">")) {
      flushProse();
      const quoteLines: string[] = [];
      while (index < expandedLines.length) {
        const quoteLine = expandedLines[index].trim();
        if (quoteLine.startsWith(">")) {
          quoteLines.push(quoteLine);
          index++;
          continue;
        }
        if (!quoteLine && expandedLines[index + 1]?.trim().startsWith(">")) {
          index++;
          continue;
        }
        break;
      }
      blocks.push(SourceBlockSchema.parse({ kind: "quote", text: quoteLines.join("\n") }));
      continue;
    }

    if (isScriptureReferenceLine(line)) {
      flushProse();
      const previous = blocks.at(-1);
      if (previous?.kind === "paragraph" && previous.text.length <= 1_200) {
        blocks[blocks.length - 1] = SourceBlockSchema.parse({
          kind: "quote",
          text: `${previous.text}\n${line}`,
        });
      } else {
        blocks.push(SourceBlockSchema.parse({ kind: "paragraph", text: line }));
      }
      index++;
      continue;
    }

    const tabTable = parseTabSeparatedTable(expandedLines, index);
    if (tabTable) {
      flushProse();
      blocks.push(SourceBlockSchema.parse({ kind: "table", rows: tabTable.rows }));
      index = tabTable.endIndex;
      continue;
    }

    const markdownTable = parseMarkdownTableBlock(expandedLines, index);
    if (markdownTable) {
      flushProse();
      blocks.push(SourceBlockSchema.parse({
        kind: "table",
        rows: [markdownTable.headers, ...markdownTable.rows],
      }));
      index = markdownTable.endIndex;
      continue;
    }

    const comparisonTable = parseCollapsedComparisonTable(expandedLines, index);
    if (comparisonTable) {
      flushProse();
      blocks.push(SourceBlockSchema.parse({ kind: "table", rows: comparisonTable.rows }));
      index = comparisonTable.endIndex;
      continue;
    }

    const markdownHeading = /^[ \t]{0,3}(#{1,6})[ \t]+(.+)$/.exec(line);
    if (markdownHeading) {
      flushProse();
      const headingText = markdownHeading[2].trim();
      if (headingText.length > 200) {
        blocks.push(SourceBlockSchema.parse({ kind: "paragraph", text: headingText }));
        index++;
        continue;
      }
      const chapter = normalizeChapterLabel(markdownHeading[2]);
      const role = chapter ? "chapter"
        : markdownHeading[1].length === 1 && blocks.length === 0 ? "book-title"
          : markdownHeading[1].length <= 2 ? "section" : "minor-heading";
      blocks.push(headingBlock(markdownHeading[2], role));
      index++;
      continue;
    }

    const chapter = normalizeChapterLabel(line);
    if (chapter) {
      flushProse();
      blocks.push(headingBlock(line, "chapter"));
      index++;
      continue;
    }

    if (line.length <= 200 && isRecognizedMatterHeading(line)) {
      flushProse();
      blocks.push(headingBlock(line, "section"));
      index++;
      continue;
    }

    if (/^[-*•]\s+/.test(line) || (/^\d+[.)]\s+/.test(line) && !isTitleCaseHeading(line))) {
      flushProse();
      blocks.push(SourceBlockSchema.parse({ kind: "paragraph", text: line }));
      index++;
      continue;
    }

    if (isTitleCaseHeading(line)) {
      flushProse();
      const title = line.replace(/^\d+\.\s*/, "").trim();
      const wordCount = title.match(/[\p{L}\p{N}][\p{L}\p{N}'’.-]*/gu)?.length ?? 0;
      const numbered = /^\d+\.\s/.test(line);
      const role = blocks.length === 0 && !numbered
        ? "book-title"
        : numbered || wordCount > 2 ? "section" : "minor-heading";
      blocks.push(headingBlock(line, role));
      index++;
      continue;
    }

    proseLines.push(line);
    index++;
  }

  flushProse();
  return blocks;
}

function getWordNodeText(node: Node): string {
  if (node.nodeType !== Node.ELEMENT_NODE) return node.textContent ?? "";
  const element = node as Element;
  if (element.localName === "tab") return "\t";
  if (element.localName === "br" || element.localName === "cr") return "\n";
  if (element.localName === "t") return element.textContent ?? "";
  return Array.from(element.childNodes).map(getWordNodeText).join("");
}

function getWordParagraphStyle(paragraph: Element): {
  role?: "book-title" | "subtitle" | "chapter" | "section" | "minor-heading";
  quote?: boolean;
} {
  const style = paragraph.getElementsByTagNameNS(WORD_NAMESPACE, "pStyle")[0];
  const value = style?.getAttributeNS(WORD_NAMESPACE, "val")?.replace(/[^a-z0-9]/gi, "").toLowerCase();
  if (value === "title") return { role: "book-title" };
  if (value === "subtitle") return { role: "subtitle" };
  const indentation = paragraph.getElementsByTagNameNS(WORD_NAMESPACE, "ind")[0];
  const leftIndent = Number(indentation?.getAttributeNS(WORD_NAMESPACE, "left") ?? indentation?.getAttributeNS(WORD_NAMESPACE, "start") ?? 0);
  if (
    /^(?:intense)?quote$/.test(value ?? "")
    || /^(?:blockquote|blocktext|scripture)$/.test(value ?? "")
    || leftIndent >= 360
  ) return { quote: true };
  const heading = /^heading([1-6])$/.exec(value ?? "");
  if (!heading) return {};
  return {
    role: heading[1] === "1" ? "chapter" : heading[1] === "2" ? "section" : "minor-heading",
  };
}

function docxBlocksFromXml(xml: string): { blocks: SourceBlock[]; title: string; subtitle: string } {
  const document = new DOMParser().parseFromString(xml, "application/xml");
  if (document.getElementsByTagName("parsererror").length > 0) {
    throw new Error("The Word document contains invalid document XML.");
  }
  const body = document.getElementsByTagNameNS(WORD_NAMESPACE, "body")[0];
  if (!body) throw new Error("The Word document has no readable manuscript body.");

  const blocks: SourceBlock[] = [];
  let pendingQuoteParagraphs: string[] = [];
  let title = "";
  let subtitle = "";
  const flushQuotes = () => {
    if (pendingQuoteParagraphs.length === 0) return;
    blocks.push(SourceBlockSchema.parse({ kind: "quote", text: pendingQuoteParagraphs.join("\n") }));
    pendingQuoteParagraphs = [];
  };

  for (const child of Array.from(body.children)) {
    if (child.localName === "p") {
      const text = getWordNodeText(child).replace(/\s+/g, " ").trim();
      if (!text) continue;
      const style = getWordParagraphStyle(child);
      if (style.quote) {
        pendingQuoteParagraphs.push(text);
        continue;
      }
      flushQuotes();
      if (style.role && text.length > 200) {
        blocks.push(SourceBlockSchema.parse({ kind: "paragraph", text }));
        continue;
      }
      if (style.role === "book-title") {
        title = text;
      } else if (style.role === "subtitle") {
        subtitle = text;
      } else if (style.role) {
        const chapter = normalizeChapterLabel(text);
        blocks.push(SourceBlockSchema.parse({
          kind: "heading",
          text: chapter?.title ?? text,
          role: chapter ? "chapter" : style.role,
          ...(chapter?.number ? { number: chapter.number } : {}),
        }));
      } else {
        const chapter = normalizeChapterLabel(text);
        blocks.push(chapter
          ? headingBlock(text, "chapter")
          : SourceBlockSchema.parse({ kind: "paragraph", text }));
      }
      continue;
    }

    if (child.localName === "tbl") {
      flushQuotes();
      const rows = Array.from(child.children)
        .filter((row) => row.localName === "tr")
        .map((row) => Array.from(row.children)
          .filter((cell) => cell.localName === "tc")
          .map((cell) => Array.from(cell.getElementsByTagNameNS(WORD_NAMESPACE, "p"))
            .map((paragraph) => getWordNodeText(paragraph).replace(/\s+/g, " ").trim())
            .filter(Boolean)
            .join(" ")))
        .filter((row) => row.some(Boolean));
      if (rows.length > 0 && Math.max(...rows.map((row) => row.length)) > 1) {
        blocks.push(SourceBlockSchema.parse({ kind: "table", rows }));
      } else {
        for (const row of rows) {
          const text = row.filter(Boolean).join(" ").trim();
          if (text) blocks.push(SourceBlockSchema.parse({ kind: "paragraph", text }));
        }
      }
    }
  }
  flushQuotes();
  return { blocks, title, subtitle };
}

function chapterTitleAndNumber(block: Extract<SourceBlock, { kind: "heading" }>, index: number) {
  const chapter = normalizeChapterLabel(block.text);
  return {
    number: block.number ?? chapter?.number ?? index,
    title: chapter?.title ?? block.text,
  };
}

function promoteNumberedChapters(blocks: SourceBlock[]): SourceBlock[] {
  if (blocks.some((block) => block.kind === "heading" && block.role === "chapter")) return blocks;
  const candidates = blocks.flatMap((block, index) => {
    if (block.kind !== "heading" || block.role !== "section") return [];
    const match = /^(\d+)[.)]\s+(.+)$/.exec(block.text);
    if (!match || match[2].trim().length > 200) return [];
    return [{ index, number: Number(match[1]), title: match[2].trim() }];
  });
  const isNumberedChapterSequence = candidates.length > 1
    && candidates.every((candidate, index) => index === 0 || candidate.number === candidates[index - 1].number + 1);
  const isSingleLeadingChapter = candidates.length === 1
    && blocks.slice(0, candidates[0].index).every((block) => (
      block.kind === "heading" && (block.role === "book-title" || block.role === "subtitle")
    ));
  if (!isNumberedChapterSequence && !isSingleLeadingChapter) return blocks;

  const byIndex = new Map(candidates.map((candidate) => [candidate.index, candidate]));
  return blocks.map((block, index) => {
    const candidate = byIndex.get(index);
    if (!candidate || block.kind !== "heading") return block;
    return SourceBlockSchema.parse({
      ...block,
      text: candidate.title,
      role: "chapter",
      number: candidate.number,
    });
  });
}

function structureBlocks(
  blocks: SourceBlock[],
  fallbackTitle: string,
  documentTitle = "",
  documentSubtitle = "",
  options: ManuscriptParseOptions = {},
): ImportedManuscript {
  let bookTitle = documentTitle.trim();
  let subtitle = documentSubtitle.trim();
  let structuredBlocks = options.singleChapter ? blocks : promoteNumberedChapters(blocks);
  if (options.singleChapter && !blocks.some((block) => block.kind === "heading" && block.role === "chapter")) {
    const headingIndex = blocks.findIndex((block) => (
      block.kind === "heading" && (block.role === "book-title" || block.role === "section")
    ));
    const firstHeading = blocks[headingIndex];
    if (headingIndex >= 0 && firstHeading?.kind === "heading") {
      const numbered = /^(\d+)[.)]\s+(.+)$/.exec(firstHeading.text);
      const promoted = SourceBlockSchema.parse({
        ...firstHeading,
        text: numbered?.[2]?.trim() ?? firstHeading.text,
        role: "chapter",
        ...(numbered ? { number: Number(numbered[1]) } : {}),
      });
      structuredBlocks = blocks.map((block, index) => index === headingIndex ? promoted : block);
      if (firstHeading.role === "book-title" && !documentTitle.trim()) bookTitle = "";
    }
  }
  const chapters: Array<{
    number: number;
    title: string;
    introParts: string[];
    sections: Array<{ heading: string; parts: string[] }>;
    keyTakeawayParts: string[];
    reflectionQuestionParts: string[];
  }> = [];
  const frontMatter = ImportedFrontMatterSchema.parse({
    preface: "",
    introduction: "",
    conclusion: "",
    aboutAuthor: null,
    resourcesList: [],
    scriptureIndex: [],
    additionalSections: [],
  });
  const backMatter = ImportedBackMatterSchema.parse({
    scriptureIndex: [],
    glossary: [],
    readingGroupGuide: [],
    recommendedResources: [],
    additionalSections: [],
  });
  let currentChapter: (typeof chapters)[number] | null = null;
  let currentSection: (typeof chapters)[number]["sections"][number] | null = null;
  let currentChapterList: "keyTakeaways" | "reflectionQuestions" | null = null;
  let currentMatter: {
    classification: Exclude<MatterHeading, { scope: "chapter" }>;
    title: string;
    parts: string[];
  } | null = null;
  let pendingIntro: string[] = [];

  const finishSection = () => {
    if (!currentChapter || !currentSection) return;
    currentChapter.sections.push(currentSection);
    currentSection = null;
  };
  const finishChapter = () => {
    finishSection();
    if (currentChapter) chapters.push(currentChapter);
    currentChapter = null;
    currentChapterList = null;
  };
  const finishMatter = () => {
    if (!currentMatter) return;
    const { classification, title, parts } = currentMatter;
    const content = normalizeImportedBody(parts);
    if (classification.scope === "front") {
      switch (classification.kind) {
        case "preface":
        case "introduction":
        case "conclusion":
          frontMatter[classification.kind] = [frontMatter[classification.kind], content].filter(Boolean).join("\n\n");
          break;
        case "aboutAuthor":
          frontMatter.aboutAuthor = [frontMatter.aboutAuthor, content].filter(Boolean).join("\n\n") || null;
          break;
        case "resourcesList":
          frontMatter.resourcesList.push(...contentLines(parts));
          break;
        case "additional":
          frontMatter.additionalSections.push({ title, content });
          break;
      }
    } else {
      switch (classification.kind) {
        case "scriptureIndex": {
          const parsed = parseScriptureIndex(parts);
          backMatter.scriptureIndex.push(...parsed.entries);
          if (parsed.unparsed.length > 0) {
            backMatter.additionalSections.push({ title: `${title} Notes`, content: parsed.unparsed.join("\n\n") });
          }
          break;
        }
        case "glossary": {
          const parsed = parseGlossaryEntries(parts);
          backMatter.glossary.push(...parsed.entries);
          if (parsed.unparsed.length > 0) {
            backMatter.additionalSections.push({ title: `${title} Notes`, content: parsed.unparsed.join("\n\n") });
          }
          break;
        }
        case "readingGroupGuide":
          backMatter.readingGroupGuide.push(...parseReadingGroupGuide(parts, chapters));
          break;
        case "recommendedResources":
          backMatter.recommendedResources.push(...contentLines(parts));
          break;
        case "additional":
          backMatter.additionalSections.push({ title, content });
          break;
      }
    }
    currentMatter = null;
  };
  const startMatter = (classification: Exclude<MatterHeading, { scope: "chapter" }>, title: string) => {
    finishSection();
    currentChapterList = null;
    let resolved: Exclude<MatterHeading, { scope: "chapter" }>;
    if (classification.scope === "auto") {
      resolved = currentChapter || chapters.length > 0
        ? { scope: "back", kind: "additional" }
        : { scope: "front", kind: "additional" };
    } else if (classification.scope === "front" && classification.kind === "resourcesList" && (currentChapter || chapters.length > 0)) {
      resolved = { scope: "back", kind: "recommendedResources" };
    } else {
      resolved = classification;
    }
    if (currentChapter) finishChapter();
    currentMatter = { classification: resolved, title, parts: [] };
  };
  const startChapter = (block: Extract<SourceBlock, { kind: "heading" }>) => {
    finishMatter();
    finishChapter();
    const chapterInfo = chapterTitleAndNumber(block, chapters.length + 1);
    currentChapter = {
      ...chapterInfo,
      introParts: pendingIntro,
      sections: [],
      keyTakeawayParts: [],
      reflectionQuestionParts: [],
    };
    pendingIntro = [];
  };
  const ensureChapter = () => {
    if (currentChapter) return;
    currentChapter = {
      number: chapters.length + 1,
      title: fallbackTitle,
      introParts: pendingIntro,
      sections: [],
      keyTakeawayParts: [],
      reflectionQuestionParts: [],
    };
    pendingIntro = [];
  };
  const addBodyPart = (part: string) => {
    if (currentMatter) {
      currentMatter.parts.push(part);
      return;
    }
    ensureChapter();
    if (currentChapterList === "keyTakeaways") currentChapter!.keyTakeawayParts.push(part);
    else if (currentChapterList === "reflectionQuestions") currentChapter!.reflectionQuestionParts.push(part);
    else if (currentSection) currentSection.parts.push(part);
    else currentChapter!.introParts.push(part);
  };
  for (const block of structuredBlocks) {
    if (block.kind === "heading") {
      const classification = classifyMatterHeading(block.text);
      if (currentMatter) {
        if (classification && classification.scope !== "chapter") {
          finishMatter();
          startMatter(classification, block.text);
        } else if (currentMatter.classification.scope === "front" && block.role === "chapter") {
          finishMatter();
          startChapter(block);
        } else {
          const heading = block.role === "chapter"
            ? `Chapter ${block.number ? `${block.number}: ` : ""}${block.text}`
            : block.text;
          currentMatter.parts.push(`### ${heading}`);
        }
        continue;
      }

      if (classification?.scope === "chapter" && currentChapter) {
        finishSection();
        currentChapterList = classification.kind;
        continue;
      }
      if (classification && classification.scope !== "chapter") {
        startMatter(classification, block.text);
        continue;
      }
      if (classification?.scope === "chapter") {
        startMatter({ scope: "front", kind: "additional" }, block.text);
        continue;
      }
      if (currentChapterList && block.role === "section" && /^\d+[.)]\s/.test(block.text)) {
        addBodyPart(block.text);
        continue;
      }
      if (block.role === "book-title") {
        if (!bookTitle) bookTitle = block.text;
      } else if (block.role === "subtitle") {
        if (!subtitle) subtitle = block.text;
      } else if (block.role === "chapter") {
        startChapter(block);
      } else if (block.role === "minor-heading") {
        currentChapterList = null;
        addBodyPart(`### ${block.text}`);
      } else {
        ensureChapter();
        finishSection();
        currentChapterList = null;
        currentSection = { heading: block.text, parts: [] };
      }
      continue;
    }

    if (block.kind === "quote") {
      addBodyPart(block.text.split("\n").map((line) => `> ${line.replace(/^>\s*/, "").trim()}`).join("\n"));
      continue;
    }

    if (block.kind === "table") {
      addBodyPart(markdownTableFromRows(block.rows));
      continue;
    }
    addBodyPart(block.text);
  }

  finishMatter();
  finishChapter();
  if (chapters.length === 0) {
    chapters.push({
      number: 1,
      title: fallbackTitle,
      introParts: pendingIntro,
      sections: [],
      keyTakeawayParts: [],
      reflectionQuestionParts: [],
    });
  }

  for (const chapter of chapters) {
    if (chapter.introParts.length > 0) {
      chapter.sections.unshift({
        heading: "Chapter Opening",
        parts: chapter.introParts,
      });
      chapter.introParts = [];
    }
    if (chapter.sections.length === 0) {
      chapter.sections.push({
        heading: "Manuscript",
        parts: chapter.introParts,
      });
      chapter.introParts = [];
    }
  }

  const scriptureIndex = backMatter.scriptureIndex.map((entry) => {
    const normalizedReference = entry.reference.toLowerCase().replace(/\s+/g, " ").replace(/[–—]/g, "-");
    const chaptersMentioningReference = chapters.filter((chapter) => {
      const chapterText = [chapter.introParts.join(" "), ...chapter.sections.map((section) => section.parts.join(" "))].join(" ")
        .toLowerCase()
        .replace(/\s+/g, " ")
        .replace(/[–—]/g, "-");
      return chapterText.includes(normalizedReference);
    }).map((chapter) => chapter.number);
    return {
      ...entry,
      chapters: entry.chapters.length > 0 ? entry.chapters : chaptersMentioningReference,
    };
  });
  const result = {
    bookTitle: bookTitle || (chapters.length === 1 && fallbackTitle === "Imported Manuscript" ? chapters[0].title : fallbackTitle),
    subtitle,
    frontMatter,
    backMatter: { ...backMatter, scriptureIndex },
    chapters: chapters.map((chapter, index) => ({
      number: chapter.number || index + 1,
      title: chapter.title || `Chapter ${index + 1}`,
      intro: normalizeImportedBody(chapter.introParts),
      keyTakeaways: contentLines(chapter.keyTakeawayParts),
      reflectionQuestions: contentLines(chapter.reflectionQuestionParts),
      sections: chapter.sections.map((section) => ({
        heading: section.heading,
        body: normalizeImportedBody(section.parts),
      })),
    })),
  };

  return ImportedManuscriptSchema.parse(result);
}

export function parsePlainTextManuscript(
  text: string,
  fallbackTitle = "Imported Manuscript",
  options: ManuscriptParseOptions = {},
): ImportedManuscript {
  const input = PlainTextImportSchema.parse({ text, fallbackTitle });
  return structureBlocks(toPlainTextBlocks(input.text), input.fallbackTitle, "", "", options);
}

export async function parseDocxManuscript(file: File, options: ManuscriptParseOptions = {}): Promise<ImportedManuscript> {
  const fileInfo = DocxFileSchema.safeParse({ name: file.name, size: file.size });
  if (!fileInfo.success) {
    throw new Error("Choose a non-empty .docx file smaller than 25 MB.");
  }

  const { default: JSZip } = await import("jszip");
  const archive = await JSZip.loadAsync(await file.arrayBuffer());
  const documentXml = archive.file("word/document.xml");
  if (!documentXml) throw new Error("This .docx file does not contain a readable Word document.");

  const { blocks, title, subtitle } = docxBlocksFromXml(await documentXml.async("string"));
  if (blocks.length === 0) throw new Error("No manuscript text or tables were found in this .docx file.");
  const fallbackTitle = fileInfo.data.name.replace(/\.docx$/i, "").replace(/[_-]+/g, " ").slice(0, 200) || "Imported Manuscript";
  return structureBlocks(blocks, fallbackTitle, title, subtitle, options);
}
