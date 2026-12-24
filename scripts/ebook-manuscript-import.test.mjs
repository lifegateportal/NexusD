import assert from "node:assert/strict";
import test from "node:test";
import {
  normalizeOrderedListParagraphs,
  parsePlainTextManuscript,
  parseMarkdownTableBlock,
} from "../lib/ebook-manuscript.ts";

test("imports flattened manuscript headings and keeps comparison tables in a section", () => {
  const manuscript = [
    "Chapter 2: The Power of Our LoveIntro text.",
    "The Weapon Satan Never Saw ComingWhen people act.",
    "Strength Under ControlA force can help.",
    "From the Golden Rule to the Believer’s Diamond RuleI compare rules:",
    "StandardCore PrincipleWhat It Means in PracticeThe Golden Rule",
    "Do unto others as you would have them do unto you.",
    "Treats your own preferences as the standard.",
    "The Platinum Rule",
    "Do unto others as they would have you do unto them.",
    "Treats the other person’s preferences as the standard.",
    "The Believer’s Diamond Rule",
    "Do unto others as Christ has done unto you.",
    "Treats Jesus’ love as the standard.",
    "When I first wrote this, I realized the comparison mattered.",
  ].join("");

  const parsed = parsePlainTextManuscript(manuscript);
  const chapter = parsed.chapters[0];

  assert.equal(parsed.bookTitle, "The Power of Our Love");
  assert.equal(chapter.number, 2);
  assert.deepEqual(chapter.sections.map((section) => section.heading), [
    "The Weapon Satan Never Saw Coming",
    "Strength Under Control",
    "From the Golden Rule to the Believer’s Diamond Rule",
  ]);
  assert.match(chapter.sections[2].body, /\| Standard \| Core Principle \| What It Means in Practice \|/);
  assert.match(chapter.sections[2].body, /\| The Platinum Rule \| Do unto others as they would have you do unto them\. \|/);
  assert.match(chapter.sections[2].body, /When I first wrote this/);
});

test("parses Markdown table rows for the studio and published reader", () => {
  const table = parseMarkdownTableBlock([
    "| Standard | Core Principle | Practice |",
    "| --- | --- | --- |",
    "| Golden | Do unto others. | Use their preferences. |",
  ], 0);

  assert.deepEqual(table, {
    headers: ["Standard", "Core Principle", "Practice"],
    rows: [["Golden", "Do unto others.", "Use their preferences."]],
    endIndex: 3,
  });
});

test("joins spaced numbered paragraphs and fixes repeated list numbering", () => {
  assert.equal(normalizeOrderedListParagraphs([
    "1. First point",
    "1. Second point",
    "1. Third point",
  ].join("\n\n")), "1. First point\n2. Second point\n3. Third point");
});

test("splits numbered section headings from run-on manuscript text", () => {
  const parsed = parsePlainTextManuscript(
    "Chapter 1: Love in PracticeThe chapter begins.1. Love Drives Out All FearWalking in love changes us.2. Love Empowers You for ExploitsFaith moves forward.",
  );

  assert.deepEqual(parsed.chapters[0].sections.map((section) => section.heading), [
    "Love in Practice",
    "Love Drives Out All Fear",
    "Love Empowers You for Exploits",
  ]);
});

test("keeps five main Markdown sections distinct and nests subpoints under their parent", () => {
  const parsed = parsePlainTextManuscript([
    "# Chapter 2: The Power of Our Love",
    "Opening paragraph.",
    "  ## The Weapon Satan Never Saw Coming",
    "Main section text.",
    "### Strength Under Control",
    "Subpoint text.",
    "## The Same Love, Entrusted to You",
    "Main section text.",
    "## From the Golden Rule to the Believer’s Diamond Rule",
    "Main section text.",
    "### Why Self-Love Is Not Enough",
    "Subpoint text.",
    "## How Divine Love Actually Behaves",
    "Main section text.",
    "## Fearless, Strong, and Unstoppable",
    "Main section text.",
  ].join("\n\n"));

  assert.deepEqual(parsed.chapters[0].sections.map((section) => section.heading), [
    "Chapter Opening",
    "The Weapon Satan Never Saw Coming",
    "The Same Love, Entrusted to You",
    "From the Golden Rule to the Believer’s Diamond Rule",
    "How Divine Love Actually Behaves",
    "Fearless, Strong, and Unstoppable",
  ]);
  assert.match(parsed.chapters[0].sections[1].body, /### Strength Under Control/);
  assert.doesNotMatch(parsed.chapters[0].sections[2].body, /Strength Under Control/);
  assert.match(parsed.chapters[0].sections[3].body, /### Why Self-Love Is Not Enough/);
});

test("keeps short nested headings and block scripture inside their parent section", () => {
  const parsed = parsePlainTextManuscript([
    "Chapter 1: The Foundation of Love",
    "The Foundation of Love",
    "Love creates a strong beginning.",
    "The Heart",
    "Love shapes every choice.",
    "> For God so loved the world.",
    "> — John 3:16",
    'The promise is clear: "God so loved the world." — John 3:16 (NIV)',
  ].join("\n\n"));

  assert.deepEqual(parsed.chapters[0].sections.map((section) => section.heading), ["The Foundation of Love"]);
  assert.match(parsed.chapters[0].sections[0].body, /### The Heart/);
  assert.match(parsed.chapters[0].sections[0].body, /> For God so loved the world\.\n> — John 3:16/);
  assert.match(parsed.chapters[0].sections[0].body, /> God so loved the world\.\n> — John 3:16 \(NIV\)/);
});

test("imports a complete book and keeps long numbered prose out of heading validation", () => {
  const longProse = `1. The first principle matters because ${"this paragraph continues with useful context ".repeat(8)}and it remains body text.`;
  const parsed = parsePlainTextManuscript([
    "# A Book of Love",
    "Chapter 1: The Beginning",
    "The Beginning",
    longProse,
    "Chapter 2: The Practice",
    "The Practice",
    "Love moves through daily choices.",
  ].join("\n\n"));

  assert.equal(parsed.bookTitle, "A Book of Love");
  assert.deepEqual(parsed.chapters.map((chapter) => chapter.title), ["The Beginning", "The Practice"]);
  assert.match(parsed.chapters[0].sections[0].body, /1\. The first principle matters/);
});

test("recognizes consecutive numbered chapter titles in a full-book import", () => {
  const parsed = parsePlainTextManuscript([
    "# A Book of Love",
    "1. The Beginning",
    "Love starts here.",
    "2. The Practice",
    "Love continues here.",
  ].join("\n\n"));

  assert.deepEqual(parsed.chapters.map((chapter) => chapter.title), ["The Beginning", "The Practice"]);
  assert.deepEqual(parsed.chapters.map((chapter) => chapter.number), [1, 2]);
});

test("promotes a single chapter title when importing chapter by chapter", () => {
  const parsed = parsePlainTextManuscript([
    "# When Nobodies Become Breaking News",
    "The chapter opens with a story.",
    "The Meaning of Change",
    "The story changes how we see the issue.",
  ].join("\n\n"), "Imported Manuscript", { singleChapter: true });

  assert.equal(parsed.chapters.length, 1);
  assert.equal(parsed.chapters[0].title, "When Nobodies Become Breaking News");
  assert.equal(parsed.chapters[0].sections[0].heading, "The Meaning of Change");
});

test("imports pre-subtitle chapter prose as its own first section", () => {
  const parsed = parsePlainTextManuscript([
    "Chapter 1: The Foundation of Love",
    "This opening paragraph belongs in the chapter body.",
    "The Foundation of Love",
    "Love creates a strong beginning.",
  ].join("\n\n"));

  assert.equal(parsed.chapters[0].intro, "");
  assert.equal(parsed.chapters[0].sections[0].heading, "Chapter Opening");
  assert.match(parsed.chapters[0].sections[0].body, /This opening paragraph belongs in the chapter body\./);
  assert.equal(parsed.chapters[0].sections[1].heading, "The Foundation of Love");
});

test("routes front matter, chapter review blocks, and typed back matter", () => {
  const parsed = parsePlainTextManuscript([
    "# A Book of Love",
    "Introduction",
    "This introduction welcomes the reader.",
    "Chapter 1: Practicing Love",
    "The chapter begins.",
    "> For God so loved the world.",
    "> — John 3:16 (NIV)",
    "Key Takeaways: Chapter 1",
    "- Put love first.",
    "- Practice it daily.",
    "Reflection Questions: Chapter 1",
    "1. Where can you show love?",
    "Conclusion",
    "This conclusion closes the book.",
    "Glossary",
    "Grace: Love given freely.",
    "Recommended Resources",
    "- A Guide to Love",
    "Scripture Index",
    "John 3:16 NIV",
    "Reading Group Guide",
    "Chapter 1: Practicing Love",
    "- What did love change?",
    "Appendix A",
    "Additional source material.",
  ].join("\n\n"));

  assert.match(parsed.frontMatter.introduction, /welcomes the reader/);
  assert.match(parsed.frontMatter.conclusion, /closes the book/);
  assert.deepEqual(parsed.chapters[0].keyTakeaways, ["Put love first.", "Practice it daily."]);
  assert.deepEqual(parsed.chapters[0].reflectionQuestions, ["Where can you show love?"]);
  assert.deepEqual(parsed.backMatter.glossary.map((entry) => entry.term), ["Grace"]);
  assert.deepEqual(parsed.backMatter.recommendedResources, ["A Guide to Love"]);
  assert.deepEqual(parsed.backMatter.scriptureIndex.map((entry) => [entry.reference, entry.translation, entry.chapters]), [
    ["John 3:16", "NIV", [1]],
  ]);
  assert.deepEqual(parsed.backMatter.readingGroupGuide[0].questions, ["What did love change?"]);
  assert.match(parsed.backMatter.additionalSections[0].content, /Additional source material/);
});
