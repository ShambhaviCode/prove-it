import type { Issue } from "./sonar.ts";

/** Rules whose fix is local and does not change behaviour. */
const LOW_RISK_RULES = new Set(
  ["javascript", "typescript"].flatMap((language) =>
    ["S1128", "S1481", "S1488"].map((id) => `${language}:${id}`)
  )
);

export function isTestFile(file: string): boolean {
  return /(^|\/)(tests?|__tests__|spec)\//i.test(file) || /[._-](test|spec)\.[cm]?[jt]sx?$/i.test(file);
}

export function pickIssue(issues: readonly Issue[]): Issue | undefined {
  return issues
    .filter(
      (issue) =>
        issue.type === "CODE_SMELL" &&
        (issue.severity === "MINOR" || issue.severity === "INFO") &&
        LOW_RISK_RULES.has(issue.rule) &&
        !isTestFile(issue.file)
    )
    .sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.key.localeCompare(b.key))[0];
}
