// Shared wording guard for every content/blog/*.md file.

const MONTHS =
  "January|February|March|April|May|June|July|August|September|October|November|December";
const MONTH_ABBR = "Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec";

const LOOKALIKE = {
  а: "a",
  е: "e",
  о: "o",
  р: "p",
  с: "c",
  у: "y",
  х: "x",
  і: "i",
  ї: "i",
  ј: "j",
  ѕ: "s",
  А: "A",
  В: "B",
  Е: "E",
  К: "K",
  М: "M",
  Н: "H",
  О: "O",
  Р: "P",
  С: "C",
  Т: "T",
  Х: "X",
  І: "I",
  ο: "o",
  α: "a",
  ρ: "p",
};

const DIGIT_RANGES = [0x0660, 0x06f0, 0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0b66, 0x0be6, 0x0c66, 0x0ce6, 0x0d66, 0x0e50, 0x0ed0, 0x0f20, 0x1040, 0x1090, 0xff10];

function asciiDigit(ch) {
  const nfkc = ch.normalize("NFKC");
  if (/^[0-9]$/.test(nfkc)) return nfkc;
  const cp = ch.codePointAt(0) ?? 0;
  for (const start of DIGIT_RANGES) {
    if (cp >= start && cp <= start + 9) return String(cp - start);
  }
  return ch;
}

/** Fold lookalikes, widths, hyphens, and invisible characters before matching. */
export function foldWording(text) {
  let folded = text.normalize("NFKC");
  folded = folded.replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g, "");
  folded = folded.replace(/[\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]/g, " ");
  folded = folded.replace(/\p{Nd}/gu, asciiDigit);
  folded = [...folded].map((ch) => LOOKALIKE[ch] ?? ch).join("");
  folded = folded.replace(/[\u2010-\u2015\u2212]/g, "-");
  return folded;
}

/**
 * @param {string} text
 * @param {{ date: string, dateDisplay: string }} allowed
 * @returns {string[]}
 */
export function wordingGuardHits(text, allowed) {
  const hits = [];
  const folded = foldWording(text);
  const stripped = folded.split(allowed.date).join(" ").split(allowed.dateDisplay).join(" ");
  const rules = [
    ["issue-ref", /#\d+/g],
    ["issue-link", /github\.com\/[^\s"')]*\/(issues|pull)\b/gi],
    [
      "status-word",
      /\b(live|lives|living|rolling[\s-]+out|rolled[\s-]+out|planned|planning|pilot|pilots|piloting|shipped|shipping|coming[\s-]+soon|beta|in[\s-]+progress|roadmaps?|currently|Q[1-4])\b/gi,
    ],
    ["iso-date", /\b\d{4}-\d{2}-\d{2}\b/g],
    ["numeric-date", /\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g],
    ["month-name", new RegExp(`\\b(${MONTHS})\\b`, "g")],
    ["month-abbrev", new RegExp(`\\b(${MONTH_ABBR})\\.?\\s+\\d{1,2}\\b`, "g")],
    ["year", /\b(19|20)\d{2}\b/g],
  ];
  for (const [rule, re] of rules) {
    for (const match of stripped.matchAll(re)) {
      const start = Math.max(0, (match.index ?? 0) - 40);
      hits.push(`${rule}: "${match[0]}" in …${stripped.slice(start, (match.index ?? 0) + match[0].length + 40)}…`);
    }
  }
  return hits;
}
