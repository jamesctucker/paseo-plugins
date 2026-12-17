export interface OutcomeText {
  summary: string;
  tests: string | null;
  decisions: string[];
}

const SUMMARY_LIMIT = 280;
const TEXT_LIMIT = 500;
const QUESTION_PHRASE = /\b(?:let me know|your call|should i|need your input|open question)\b/i;
const TEST_RESULT = /(?:\b\d+\s+(?:tests?\s+)?(?:passed|failed)\b|\ball tests (?:passed|failed)\b|\btests?\s*:)/i;
const TEST_COMMAND = /\b(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test\b|\bvitest\b|\bjest\b|\bpytest\b|\bgo\s+test\b|\bcargo\s+test\b)/i;
const TEST_COMMAND_RESULT = /\b(?:pass(?:ed)?|fail(?:ed)?|successful|success|green)\b/i;

/** Remove fenced blocks before looking for structure so quoted instructions stay data. */
function withoutFencedCode(text: string): string {
  const kept: string[] = [];
  let fence: { character: string; length: number } | null = null;
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker?.[0] === fence.character && marker.length >= fence.length && line.slice(line.indexOf(marker) + marker.length).trim() === "") {
        fence = null;
      }
      continue;
    }
    if (marker) {
      fence = { character: marker[0], length: marker.length };
      continue;
    }
    kept.push(line);
  }
  return kept.join("\n");
}

function withoutCode(text: string): string {
  return withoutFencedCode(text).replace(/(`+)[\s\S]*?\1/g, " ");
}

function flatten(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Markdown that carries no meaning as plain text: emphasis, links, list and rule marks. */
function plain(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|~~)(.*?)\1/g, "$2")
    .replace(/^[\s>*_:-]+/, "")
    .replace(/[\s*_]+$/, "")
    .trim();
}

function capDecisions(decisions: string[]): string[] {
  return decisions.slice(0, 5).map((decision) => decision.slice(0, TEXT_LIMIT));
}

function label(line: string): { name: "summary" | "tests" | "decisions"; value: string } | null {
  // Both **Summary:** and **Summary**: occur in otherwise valid agent reports.
  const normalized = line.trim().replace(/^\*\*(summary|tests|decisions)\s*:\s*\*\*/i, "$1:");
  const match = /^(?:\*\*)?(summary|tests|decisions)(?:\*\*)?\s*:\s*(.*)$/i.exec(normalized);
  return match ? { name: match[1].toLowerCase() as "summary" | "tests" | "decisions", value: match[2].trim() } : null;
}

function isMarker(line: string): boolean {
  const undecorated = line.trim().replace(/^[#\s*_-]+/, "").replace(/[#\s*_-]+$/, "");
  return undecorated === "HANDOFF";
}

export function parseHandoff(text: string): OutcomeText | null {
  const lines = withoutFencedCode(text).split("\n");
  const marker = lines.findIndex(isMarker);
  if (marker === -1) return null;

  const summary: string[] = [];
  const tests: string[] = [];
  const decisions: string[] = [];
  let section: "summary" | "tests" | "decisions" | "done" | null = null;

  for (const line of lines.slice(marker + 1)) {
    const next = label(line);
    if (next && section !== "done") {
      section = next.name;
      if (next.name === "decisions") {
        if (/^none$/i.test(next.value)) section = "done";
        else if (/^-\s+/.test(next.value)) decisions.push(next.value.replace(/^-\s+/, "").trim());
      } else if (next.value) {
        (next.name === "summary" ? summary : tests).push(next.value);
      }
      continue;
    }
    if (section === "summary" || section === "tests") {
      if (line.trim()) (section === "summary" ? summary : tests).push(line.trim());
      continue;
    }
    if (section !== "decisions") continue;

    const bullet = /^\s*-\s+(.*)$/.exec(line);
    if (bullet) {
      decisions.push(bullet[1].trim());
    } else if (/^\s+\S/.test(line) && decisions.length > 0) {
      decisions[decisions.length - 1] = flatten(`${decisions[decisions.length - 1]} ${line}`);
    } else if (!/^[ \t]/.test(line)) {
      section = "done";
    }
  }

  return {
    summary: flatten(summary.join(" ")),
    tests: tests.length ? flatten(tests.join(" ")).slice(0, TEXT_LIMIT) : null,
    decisions: capDecisions(decisions.filter(Boolean)),
  };
}

function truncateSummary(summary: string): string {
  if (summary.length <= SUMMARY_LIMIT) return summary;
  const room = summary.slice(0, SUMMARY_LIMIT - 1);
  const boundary = room.lastIndexOf(" ");
  return `${room.slice(0, boundary > 0 ? boundary : room.length).trimEnd()}…`;
}

/** The first paragraph that says something: headings, rules and labels are structure, not the outcome. */
function firstParagraph(text: string): string {
  for (const paragraph of text.trim().split(/\n\s*\n/)) {
    const lines = paragraph.split("\n").filter((line) => !/^\s*(#{1,6}\s|[-*_]\s|[-*_]{3,}\s*$)/.test(line));
    const summary = truncateSummary(flatten(lines.map(plain).join(" ")));
    if (summary) return summary;
  }
  return "";
}

function inferredTests(lines: string[]): string | null {
  for (const line of lines) {
    const flat = plain(flatten(line));
    if (!flat) continue;
    if (TEST_RESULT.test(flat) || (TEST_COMMAND.test(flat) && TEST_COMMAND_RESULT.test(flat))) return flat;
  }
  return null;
}

function inferredDecisions(text: string): string[] {
  const decisions: string[] = [];
  for (const part of text.split(/(?<=[.!?])\s+|\n+/)) {
    const sentence = flatten(part).replace(/^[-*]\s+/, "");
    if (!sentence || (!/\?$/.test(sentence) && !QUESTION_PHRASE.test(sentence))) continue;
    decisions.push(sentence);
    if (decisions.length === 3) break;
  }
  return capDecisions(decisions);
}

export function inferOutcome(text: string): OutcomeText {
  const clean = withoutCode(text);
  return {
    summary: firstParagraph(clean),
    tests: inferredTests(clean.split("\n")),
    decisions: inferredDecisions(clean),
  };
}
