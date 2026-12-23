import type { Verdict } from "./skeptic.ts";

const escape = (text: string) =>
  text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const SECTIONS = [
  ["needs_you", "Needs you"],
  ["rejected", "Rejected"],
  ["fixed", "Fixed"]
] as const;

export function renderReport(verdicts: readonly Verdict[], notes: readonly string[] = []): string {
  const sections = SECTIONS.map(([kind, title]) => {
    const items = verdicts.filter((v) => v.verdict === kind).map((v) => {
      const rows = v.checks
        .map((c) => `<li>${c.passed ? "PASS" : "FAIL"} ${escape(c.check)}: <code>${escape(c.detail)}</code></li>`)
        .join("");
      const commit = v.head ? ` at <code>${escape(v.head.slice(0, 10))}</code>` : "";
      return `<article><h3>${escape(v.issue.rule)} in ${escape(v.issue.file)}:${v.issue.line}</h3>
<p>${escape(v.issue.message)}</p><p>Branch <code>${escape(v.branch)}</code>${commit}. Not pushed.</p><ul>${rows}</ul></article>`;
    });
    if (kind === "needs_you") items.push(...notes.map((note) => `<p>${escape(note)}</p>`));
    return `<section id="${kind}"><h2>${title} (${items.length})</h2>${items.join("\n") || "<p>Nothing.</p>"}</section>`;
  });
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Prove It: morning report</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:52rem;margin:2rem auto;padding:0 1rem}
code{white-space:pre-wrap;overflow-wrap:anywhere}article{border-left:3px solid #999;padding-left:1rem}</style></head>
<body><h1>Prove It: morning report</h1><p>Generated ${new Date().toISOString()}</p>
${sections.join("\n")}
</body></html>
`;
}
