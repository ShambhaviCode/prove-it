import type { Issue } from "./sonar.ts";

/** Rules whose fix is local and does not change behaviour. */
const LOW_RISK_RULES = new Set(
  ["javascript", "typescript"].flatMap((language) =>
    ["S1128", "S1481", "S1488"].map((id) => `${language}:${id}`)
  )
);

/** S7773 also covers `isNaN` and `isFinite`, whose `Number.` forms behave differently. */
const SAME_BEHAVIOUR = /Number\.(parseInt|parseFloat|NaN)\b/;

function isLowRiskRule(issue: Issue): boolean {
  if (issue.rule === "javascript:S7773" || issue.rule === "typescript:S7773") {
    return SAME_BEHAVIOUR.test(issue.message);
  }
  return LOW_RISK_RULES.has(issue.rule);
}

export function isTestFile(file: string): boolean {
  return /(^|\/)(tests?|__tests__|spec)\//i.test(file) || /[._-](test|spec)\.[cm]?[jt]sx?$/i.test(file);
}

export function pickIssue(issues: readonly Issue[]): Issue | undefined {
  return issues
    .filter(
      (issue) =>
        issue.type === "CODE_SMELL" &&
        (issue.severity === "MINOR" || issue.severity === "INFO") &&
        isLowRiskRule(issue) &&
        !isTestFile(issue.file)
    )
    .sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.key.localeCompare(b.key))[0];
}
