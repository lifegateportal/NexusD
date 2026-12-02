/**
 * scripture-formatter.ts
 * Unified scripture formatting for PDF, EPUB, DOCX, and LLM prompts.
 * 
 * CANONICAL FORMATS (Chicago Manual + Premium Print Standard):
 * 
 * 1. SHORT INLINE (under 40 words, woven into sentence):
 *    *"verse text"* (Book Chapter:Verse Translation)
 *    Example: Paul writes *"I can do all things through Christ who strengthens me"* (Philippians 4:13 NIV).
 * 
 * 2. SHORT STANDALONE (under 40 words, quoted as own statement):
 *    > Verse text here.
 *    > — Book Chapter:Verse (Translation)
 * 
 * 3. LONG BLOCK (40+ words — mandatory blockquote, no quotation marks):
 *    > Verse text here, continuing across
 *    > multiple lines as needed.
 *    > — Book Chapter:Verse (Translation)
 * 
 * CRITICAL RULES:
 * - Reference ALWAYS ends with translation in parentheses: (NIV), (KJV), (ESV)
 * - Reference ALWAYS preceded by em-dash: \u2014 or — in markdown
 * - Block quotes NEVER use quotation marks around the verse text
 * - Block quotes ALWAYS have reference on separate line
 * - Inline quotes ALWAYS have reference immediately after closing quote, same line
 */

export type ScriptureQuote = {
  text: string;
  reference?: string;
  translation?: string;
};

const BIBLE_BOOK_NAME_SOURCE = "(?:[1-3]\\s+)?(?:genesis|exodus|leviticus|numbers|deuteronomy|joshua|judges|ruth|samuel|kings|chronicles|ezra|nehemiah|esther|job|psalms?|proverbs?|ecclesiastes|song of solomon|song of songs|isaiah|jeremiah|lamentations|ezekiel|daniel|hosea|joel|amos|obadiah|jonah|micah|nahum|habakkuk|zephaniah|haggai|zechariah|malachi|matthew|mark|luke|john|acts|romans|corinthians|galatians|ephesians|philippians|colossians|thessalonians|timothy|titus|philemon|hebrews|james|peter|jude|revelation)";
const BIBLE_BOOK_PATTERN = new RegExp(`\\b${BIBLE_BOOK_NAME_SOURCE}\\s+\\d+:\\d+`, "i");
const SCRIPTURE_CITATION_RE = new RegExp(`^(${BIBLE_BOOK_NAME_SOURCE}\\s+\\d+:\\d+(?:[-–]\\d+)?)(?:\\s+([A-Za-z][A-Za-z0-9-]*))?$`, "i");
const SCRIPTURE_REFERENCE_LINE_RE = new RegExp(`^[-—–]?\\s*${BIBLE_BOOK_NAME_SOURCE}\\s+\\d+:\\d+(?:[-–]\\d+)?(?:\\s*\\([^)]+\\))?(?:\\s+[A-Za-z][A-Za-z0-9-]*)?$`, "i");
const INLINE_SCRIPTURE_RE = new RegExp(`(["“])([^"”\\n]{3,})["”]\\s*(?:[—–-]\\s*)?(?:\\(([^)]+)\\)|(${BIBLE_BOOK_NAME_SOURCE}\\s+\\d+:\\d+(?:[-–]\\d+)?)(?:\\s*\\(([^)]+)\\))?)`, "gi");

/**
 * Parse a markdown blockquote paragraph (lines starting with '> ') into
 * a normalized ScriptureQuote object. Returns null if not a blockquote.
 */
export function parseMarkdownBlockquote(paragraph: string): ScriptureQuote | null {
  if (!paragraph.startsWith("> ") && !paragraph.startsWith(">")) return null;
  
  // Strip ALL leading '>' levels — handles nested '> > text' and LLM '> > ref' formats
  const lines = paragraph.split("\n")
    .map((l) => l.replace(/^(>\s*)+/, "").trim())
    .filter(Boolean);
  
  if (lines.length === 0) return null;

  // Reference detection: em-dash prefix OR a bare scripture citation (Book Chapter:Verse)
  const refPattern = /^[\u2014\-\u2013]|^\*[\u2014\-\u2013]|^(?:[1-9]\s+)?[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?\s+\d+:\d+/;
  let refLineIdx = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (refPattern.test(lines[i].trim())) { 
      refLineIdx = i; 
      break; 
    }
  }

  // Handle inline ">.  BookName chapter:verse" separators embedded at the end of a verse line
  let verseLines = refLineIdx > 0 ? lines.slice(0, refLineIdx) : lines;
  let inlineRef = "";
  
  if (refLineIdx < 0 && verseLines.length > 0) {
    const lastLine = verseLines[verseLines.length - 1];
    const inlineMatch = lastLine.match(
      /^(.*?)\s*>\.?\s+((?:[1-9]\s+)?[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?\s+\d+:\d+(?:[:\u2013\-]\d+)?\s*(?:\([^)]*\))?)\s*$/
    );
    if (inlineMatch && inlineMatch[1].trim()) {
      verseLines = [...verseLines.slice(0, -1), inlineMatch[1].trim()];
      inlineRef = inlineMatch[2].trim();
    } else {
      // Handle citations glued directly onto the verse text with no ">" marker at all,
      // e.g. LLM output: "...triumphing over them by the cross.. Colossians 2:13-15 (NIV)"
      // Requires the parenthetical translation so ordinary prose ("at 3:16 pm") never matches.
      const bareMatch = lastLine.match(
        /^(.*?[.!?])\.?\s+((?:[1-9]\s+)?[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?\s+\d+:\d+(?:[\u2013-]\d+)?\s*\([^)]+\))\s*$/
      );
      if (bareMatch && bareMatch[1].trim()) {
        verseLines = [...verseLines.slice(0, -1), bareMatch[1].trim()];
        inlineRef = bareMatch[2].trim();
      }
    }
  }

  // Strip any remaining stray ">" symbols from the verse text itself
  const cleanedVerseLines = verseLines.map((line) => 
    line.replace(/>\s+/g, " ").replace(/>\./g, "").trim()
  );

  const refRaw = inlineRef || (refLineIdx >= 0 ? lines[refLineIdx] : "");
  const refClean = refRaw.replace(/^\*?[\u2014\-\u2013]\s*/, "").replace(/\*$/, "").trim();
  
  // Extract translation from parentheses at end: "John 3:16 (NIV)"
  const transMatch = refClean.match(/^(.+?)\s*\(([^)]+)\)\s*$/);

  return {
    text: cleanedVerseLines.join("\n").trim(),
    reference: transMatch ? transMatch[1].trim() : (refClean || undefined),
    translation: transMatch ? transMatch[2].trim() : undefined,
  };
}

/**
 * Format a scripture reference with translation consistently.
 * Always returns: "— Reference (Translation)" or "— Reference" if no translation.
 */
export function formatScriptureReference(reference: string | undefined, translation: string | undefined): string {
  if (!reference) return "";
  const trans = translation ? ` (${translation})` : "";
  return `\u2014 ${reference}${trans}`;
}

/**
 * Detect if text contains a Bible reference.
 */
export function containsScripture(text: string): boolean {
  return BIBLE_BOOK_PATTERN.test(text);
}

function citationParts(rawCitation: string, trailingTranslation?: string): { reference: string; translation?: string } {
  const parsed = rawCitation.trim().match(SCRIPTURE_CITATION_RE);
  if (!parsed) return { reference: rawCitation.trim(), translation: trailingTranslation?.trim() || undefined };
  return { reference: parsed[1], translation: trailingTranslation?.trim() || parsed[2] || undefined };
}

function normalizeReferenceLine(line: string): string {
  const cleaned = line.replace(/^>\s*/, "").replace(/^[-—–]\s*/, "").trim();
  const citationMatch = cleaned.match(new RegExp(`^(${BIBLE_BOOK_NAME_SOURCE}\\s+\\d+:\\d+(?:[-–]\\d+)?)(?:\\s*\\(([^)]+)\\))?(?:\\s+([A-Za-z][A-Za-z0-9-]*))?$`, "i"));
  if (!citationMatch) return `> ${cleaned}`;
  return `> ${formatScriptureReference(citationMatch[1], citationMatch[2] || citationMatch[3])}`;
}

function normalizeInlineScripture(text: string): string {
  INLINE_SCRIPTURE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  let cursor = 0;
  const parts: string[] = [];

  while ((match = INLINE_SCRIPTURE_RE.exec(text))) {
    const lead = text.slice(cursor, match.index).trim();
    if (lead) parts.push(`${lead.replace(/[,:;]\s*$/, "")}:`);
    const citation = citationParts(match[3] || match[4] || "", match[5]);
    parts.push(`> ${match[2].trim()}\n> ${formatScriptureReference(citation.reference, citation.translation)}`);
    cursor = match.index + match[0].length;
  }

  if (parts.length === 0) return text;
  const trailing = text.slice(cursor).replace(/^\s*[,.;!?]\s*/, "").trim();
  if (trailing) parts.push(trailing);
  return parts.join("\n\n");
}

function normalizeBlockquote(paragraph: string): string {
  const lines = paragraph.split("\n").map((line) => line.replace(/^>\s?/, "").trim()).filter(Boolean);
  const referenceIndex = lines.findIndex((line) => SCRIPTURE_REFERENCE_LINE_RE.test(line));
  if (referenceIndex < 0) return normalizeInlineScripture(paragraph);

  const verseLines = lines.slice(0, referenceIndex).map((line) => `> ${line}`);
  return [...verseLines, normalizeReferenceLine(lines[referenceIndex])].join("\n");
}

export function normalizeScriptureBlockquotes(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => paragraph.startsWith(">") ? normalizeBlockquote(paragraph) : normalizeInlineScripture(paragraph))
    .join("\n\n");
}

/**
 * Canonical prompt text for scripture formatting rules.
 * SINGLE SOURCE OF TRUTH — every route that generates or rewrites scripture
 * content must import this exact constant. Never re-type a local copy;
 * copies drift (comma placement, translation fallback wording, dash style)
 * and produce inconsistent citations across the manuscript.
 */
export const SCRIPTURE_FORMATTING_RULES = `═══ SCRIPTURE FORMATTING — BLOCKQUOTE-ONLY STANDARD (Chicago Manual of Style + SBL citation conventions + Premium Print) ═══

SCRIPTURE PLACEMENT — BLOCKQUOTE ONLY (ALL LENGTHS):
• EVERY scripture quote MUST be a standalone blockquote, never inline prose.
• NO exceptions — even single-verse quotes (10–15 words) are blockquotes.
• Introduction sentence MUST end with a colon (:) immediately before the blockquote.
• Blank line between intro sentence and blockquote opening.

THREE-PART PATTERN (mandatory for every scripture):
1. INTRODUCTION: Sentence ending with colon (e.g., "Jesus gave this command:")
2. BLOCKQUOTE: Verse text in markdown blockquote with reference on separate line
3. APPLICATION: Next paragraph must advance meaning, never restate the verse

EXAMPLE (ANY LENGTH):
Jesus issued a sharp command:

> "Hold thy peace, and come out of him."
> — Mark 1:25 (KJV)

The demon obeyed immediately, showing Christ's authority over spiritual forces.

BLOCKQUOTE FORMAT (all scriptures):
> Verse text here (use exact speaker quotation or verbatim translation).
> — Book Chapter:Verse (Translation)

For verses 40+ words (multi-line):
> Verse text here, continuing across
> multiple lines as needed.
> — Book Chapter:Verse (Translation)

REFERENCE FORMATTING (apply exactly, no variation):
• Format: "— Book Chapter:Verse (Translation)" — always preceded by em-dash on separate line.
• No comma between verse and translation: "(John 3:16 NIV)" — never "(John 3:16, NIV)".
• Chapter and verse separated by a colon, never a period: "John 3:16", not "John 3.16".
• Verse ranges use an en dash: "John 3:16–17", not "John 3:16-17".
• Cross-chapter ranges: "Romans 8:35–9:1".
• Numbered books use Arabic numeral: "1 Corinthians 13:4", "2 Timothy 3:16".
• One citation per contiguous passage. Never stack non-contiguous verses; cite each with its own complete reference.
• Em-dash is ONLY used before scripture references ("— Book Chapter:Verse"). Never appears in prose.
• Normalize all references to 'Book Chapter:Verse' format — no abbreviations in citations (John, not Jn; Romans, not Rom).

TRANSLATION ABBREVIATION — REQUIRED AND RESOLVED, NEVER A PLACEHOLDER:
• Every quoted verse carries a real, standard translation abbreviation in parentheses: NIV, ESV, KJV, NKJV, NASB, NLT, CSB, NRSV, RSV, AMP, MSG, CEV, GNT, NET, or HCSB. Never invent an abbreviation.
• If the speaker stated the translation, use exactly that one.
• If the speaker did not state a translation, use the book's designated primary translation for that quote. NEVER print a placeholder such as "(translation unspecified)" into finished prose — that string must never reach a reader.
• When a book uses more than one translation, state the abbreviation on every quotation, every time. Do not rely on an implied "default" once a second translation has appeared anywhere in the book.

SCRIPTURE DETECTION & CLEANUP:
• Detect ALL scriptures in source: direct quotes, paraphrases, and clear allusions ("the Shepherd leads us" = Psalm 23).
• Remove ALL audience-directed language before extracting scripture: "turn to your neighbor", "open your Bibles", "say amen", "in this room today", etc.
• Strip speaker markers from quoted verse: (speaker: "verse text") → "verse text"
• Normalize translation names: MSG → Message, msg → Message, "new international" → NIV

VERBATIM ACCURACY — ABSOLUTE:
• When the source provides a complete quotation, reproduce scripture EXACTLY as quoted: exact wording, exact punctuation, exact capitalization. Never paraphrase, modernize, silently correct, or smooth a verse's wording.
• If the source omits words mid-verse, mark the omission with a spaced ellipsis: " . . . " (three spaced periods; four when the omission follows a sentence-ending period). Never use an unspaced "...".
• Use curly quotation marks only ("..." not straight "..."), with single curly quotes for a quotation nested inside the verse text ('...').

FULL-PASSAGE QUOTING — NEXUSLM REQUIREMENT:
• A direct quotation cited as a single verse or contiguous range MUST reproduce the complete cited verse or range. Never attach a full reference to only a clause or sentence fragment.
• Do not use an ellipsis to shorten a single-verse or contiguous-range quotation in NexusLM output. Resolve the complete text from the stated translation before returning it.
• If the stated translation cannot be verified, do not silently fill gaps from another translation and do not present a partial quotation as complete. State that the quotation needs verification or use a citation-only reference.
• Apply this procedure in order: identify the reference, identify the translation, obtain the canonical passage, compare the draft text, then replace any partial text with the complete canonical passage before delivery.
• Never reproduce a Bible provider's copyright, licensing, API, or retrieval notice as Scripture. If a provider returns a notice instead of the passage, use the verified source wording or a citation-only reference.

PLACEMENT AND SEQUENCING:
• INTRODUCTION SENTENCE + BLOCKQUOTE + APPLICATION: Every scripture must follow this 3-part pattern.
• When a central passage anchors the section, place it as the first blockquote, after the section opening.
• No post-quote restatement. The sentence after scripture must advance, apply, or land an implication, not echo what the verse just said.
• Include original Greek or Hebrew terms exactly as stated in the source: the Greek word *transliteration*, meaning "definition."
• Quote each scripture in full ONCE per section. Every subsequent reference to that same passage uses shorthand only: "As Jesus said in John 15:5..." — never reprint the verse text again.
• Never add biblical background (historical setting, authorial intent, cultural or manuscript context) unless the source explicitly stated it.
• Every scripture must complete TEXT → TRUTH → APPLICATION within 2–3 paragraphs of the quotation.`;

export const NEXUSLM_SCRIPTURE_FORMATTING_RULES = `SCRIPTURE PRESENTATION — BLOCKQUOTES ALWAYS:
• Every time you reproduce Scripture wording, place the complete quoted passage in its own standalone Markdown blockquote, regardless of length or the user's requested format.
• Never put Scripture quotations inline, inside a prose paragraph, or on an unquoted continuation line. Prefix every line of the passage with "> ".
• Put the citation on its own blockquote line, also prefixed with "> ", using the format "> — Book Chapter:Verse (Translation)".
• Keep any lead-in or explanation outside the blockquote, separated from it by a blank line. Do not impose a fixed lead-in or application template.
• Example:
  Jesus gave this instruction:

  > A new commandment I give unto you, That ye love one another; as I have loved you, that ye also love one another.
  > — John 13:34 (KJV)

  The command reshapes how the community treats one another.
• Preserve wording, punctuation, capitalization, translation, and source-provided omissions. Do not invent a translation or silently substitute a different passage.
• When the complete wording is not available in the supplied material, do not fabricate it; use a reference-only citation or explain the uncertainty in prose.
• A reference or paraphrase without quoted Scripture wording may remain in prose. Do not add speculative biblical allusions or background unless requested.
• Keep surrounding prose natural, finished, and in the exact Markdown/JSON field requested by the user.`;

export function requestsStandaloneScriptureBlockquotes(instruction: string): boolean {
  const normalized = instruction.toLowerCase();
  if (/\b(?:do not|don't|without|avoid|no)\b[\s\S]{0,80}\bblock\s*quotes?\b/.test(normalized)) {
    return false;
  }
  if (
    /\b(?:inline|in-line|prose)\b[\s\S]{0,80}\bblock\s*quotes?\b/.test(normalized)
    || /\bblock\s*quotes?\b[\s\S]{0,80}\b(?:instead of|rather than)\b[\s\S]{0,80}\b(?:inline|in-line|prose)\b/.test(normalized)
  ) {
    return false;
  }

  const requestsBlockquotes = /\b(?:block\s*quotes?|block\s+form|standalone\s+(?:quotes?|passages?))\b/.test(normalized);
  const mentionsScripture = /\b(?:scriptures?|bible\s+verses?|verses?|passages?)\b/.test(normalized);
  return requestsBlockquotes && mentionsScripture;
}
