type TranscriptSource = { label: string; text: string };

const MAX_TRANSCRIPT_EVIDENCE_CHARACTERS = 180_000;
const MAX_PASSAGE_CHARACTERS = 1_800;
const MAX_SEARCH_TERMS = 320;
const STOP_WORDS = new Set(
  "about after again against all also am an and any are as at be because been before being between both but by can could did do does doing down during each few for from further had has have having he her here hers herself him himself his how i if in into is it its itself just me more most my myself no nor not now of off on once only or other our ours ourselves out over own same she should so some such than that the their theirs them themselves then there these they this those through to too under until up very was we were what when where which while who whom why will with would you your yours yourself yourselves".split(" "),
);

function splitPassages(text: string): string[] {
  const passages: string[] = [];
  let start = 0;

  while (start < text.length) {
    let end = Math.min(start + MAX_PASSAGE_CHARACTERS, text.length);
    if (end < text.length) {
      const boundary = text.lastIndexOf(" ", end);
      if (boundary > start + Math.floor(MAX_PASSAGE_CHARACTERS * 0.6)) end = boundary;
    }

    const passage = text.slice(start, end).trim();
    if (passage) passages.push(passage);
    start = end;
    while (/\s/.test(text[start] ?? "")) start += 1;
  }

  return passages;
}

function createSearchTerms(query: string, targetText: string): Map<string, number> {
  const weights = new Map<string, number>();
  const addTerms = (text: string, weight: number) => {
    const tokens = text.toLowerCase().match(/[a-z0-9][a-z0-9'-]{2,}/g) ?? [];
    for (const token of tokens) {
      if (STOP_WORDS.has(token)) continue;
      weights.set(token, Math.min(12, (weights.get(token) ?? 0) + weight));
    }
  };

  addTerms(query, 3);
  addTerms(targetText, 1);
  return new Map(
    [...weights.entries()]
      .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
      .slice(0, MAX_SEARCH_TERMS),
  );
}

function scorePassage(passage: string, terms: Map<string, number>): number {
  const tokens = new Set(passage.toLowerCase().match(/[a-z0-9][a-z0-9'-]{2,}/g) ?? []);
  let score = 0;
  for (const [term, weight] of terms) {
    if (tokens.has(term)) score += weight;
  }
  return score;
}

function selectPassages(passages: string[], terms: Map<string, number>, characterBudget: number): string[] {
  const maximumPassages = Math.max(1, Math.floor(characterBudget / MAX_PASSAGE_CHARACTERS));
  const ranked = passages
    .map((passage, index) => ({ index, score: scorePassage(passage, terms) }))
    .sort((left, right) => right.score - left.score || left.index - right.index);
  const selected = new Set<number>();
  const relevancePassageCount = Math.max(1, Math.floor(maximumPassages * 0.7));

  for (const passage of ranked) {
    if (passage.score === 0 || selected.size >= relevancePassageCount) break;
    selected.add(passage.index);
  }

  for (let sample = 0; selected.size < maximumPassages && sample < maximumPassages; sample += 1) {
    const index = Math.min(
      passages.length - 1,
      Math.floor(((sample + 0.5) * passages.length) / maximumPassages),
    );
    selected.add(index);
  }
  for (const passage of ranked) {
    if (selected.size >= maximumPassages) break;
    selected.add(passage.index);
  }

  return [...selected]
    .sort((left, right) => left - right)
    .map((index) => passages[index]);
}

export function buildNexusLMTranscriptEvidence(
  transcriptSources: TranscriptSource[],
  query: string,
  targetText: string,
): string {
  const sources = transcriptSources.filter((source) => source.text.trim().length > 0);
  if (sources.length === 0) return "";

  const totalCharacters = sources.reduce((total, source) => total + source.text.length, 0);
  if (totalCharacters <= MAX_TRANSCRIPT_EVIDENCE_CHARACTERS) {
    return [
      "ALL SUPPLIED ORIGINAL TRANSCRIPT SLOTS — COMPLETE TEXT:",
      ...sources.map((source, index) => `TRANSCRIPT SLOT ${index + 1} | ${source.label}\n${source.text}`),
    ].join("\n\n---\n\n");
  }

  const terms = createSearchTerms(query, targetText);
  const characterBudgetPerSlot = Math.floor(MAX_TRANSCRIPT_EVIDENCE_CHARACTERS / sources.length);
  const slotEvidence = sources.map((source, index) => {
    const passages = splitPassages(source.text);
    const selected = selectPassages(passages, terms, characterBudgetPerSlot);
    const sourcePassages = selected
      .map((passage, passageIndex) => `[SOURCE PASSAGE ${passageIndex + 1}]\n${passage}`)
      .join("\n\n");
    return `TRANSCRIPT SLOT ${index + 1} | ${source.label} | selected ${selected.length} of ${passages.length} passages from the full transcript\n${sourcePassages}`;
  });

  return [
    "ALL SUPPLIED ORIGINAL TRANSCRIPT SLOTS — THE COMBINED SOURCES EXCEED THE CONTEXT BUDGET, SO RELEVANT AND DISTRIBUTED PASSAGES FROM EVERY FULL TRANSCRIPT ARE INCLUDED:",
    ...slotEvidence,
  ].join("\n\n---\n\n");
}
