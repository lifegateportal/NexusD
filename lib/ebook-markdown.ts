const SCRIPTURE_REFERENCE_MARKER =
  />\s*(?:>\s*)*[—–-]\s*(?:[1-3]\s+)?[A-Z][A-Za-z]+(?:\s+[A-Za-z][A-Za-z]+){0,3}\s+\d+:\d+(?:[–-]\d+)?/;

const REFERENCE_WITH_TRAILING_PROSE =
  /^(>\s*[—–-]\s*(?:[1-3]\s+)?[A-Z][A-Za-z]+(?:\s+[A-Za-z][A-Za-z]+){0,3}\s+\d+:\d+(?:[–-]\d+)?(?:\s+\([^)]+\))?)(\s+.+)$/;

export function normalizeEmbeddedScriptureBlockquotes(text: string): string {
  return text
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
    .join("\n");
}

export function stripMarkdownForBookPreview(text: string): string {
  return normalizeEmbeddedScriptureBlockquotes(text)
    .split("\n")
    .map((line) => line
      .replace(/^\s*>\s?/, "")
      .replace(/^\s*#{1,6}\s+/, "")
      .replace(/^\s*(?:[-+*]|\d+[.)])\s+/, "")
      .replace(/\*{1,3}/g, "")
      .replace(/~~/g, "")
      .replace(/`/g, "")
      .trim())
    .filter(Boolean)
    .join(" ");
}
