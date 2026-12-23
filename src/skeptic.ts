import { execFile } from "node:child_process";
import { join } from "node:path";
import { safeName, type FixResult } from "./fixer.ts";
import { writeAtomic, type Log } from "./files.ts";
import { freshCheckout, git } from "./git.ts";
import { isTestFile } from "./scout.ts";
import type { Issue } from "./sonar.ts";

export interface Check {
  readonly check: string;
  readonly passed: boolean;
  readonly detail: string;
}

export interface Verdict {
  readonly verdict: "fixed" | "rejected" | "needs_you";
  readonly issue: Issue;
  readonly branch: string;
  readonly head?: string;
  readonly checks: readonly Check[];
}

/** Scans a directory and returns the open issues of that fresh analysis. */
export type Scan = (dir: string) => Promise<Issue[]>;

export interface SkepticOptions {
  readonly repo: string;
  readonly runsDir: string;
  readonly baselineIssues: () => Promise<Issue[]>;
  readonly scan: Scan;
  readonly log: Log;
}

const SUPPRESSION =
  /NOSONAR|NOPMD|NOLINT|eslint-disable|@ts-ignore|@ts-nocheck|@ts-expect-error|@SuppressWarnings|#\s*noqa|(c8|istanbul) ignore/i;
const PROTECTED_CONFIG =
  /(^|\/)(sonar-project\.properties|\.sonarcloud\.properties|package(-lock)?\.json|tsconfig[^/]*\.json|\.?eslint[^/]*|\.gitignore|\.gitattributes)$|^\.github\//i;

/** Checks on the diff alone. `numstat` is `git diff --numstat --no-renames` output. */
export function inspectDiff(numstat: string, patch: string): Check[] {
  const files = numstat
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [added, removed, ...path] = line.split("\t");
      return { added, removed, path: path.join("\t") };
    });
  // A deleted or rewritten test shows as removed lines; `-` marks a binary file.
  const weakened = files.filter((file) => isTestFile(file.path) && file.removed !== "0");
  const addedLines = patch.split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++ "));
  const suppressions = addedLines.filter((line) => SUPPRESSION.test(line));
  const skips = addedLines.filter((line) => /\.(skip|todo|only)\s*\(|\b(skip|todo|only)\s*:/.test(line));
  const config = files.filter((file) => PROTECTED_CONFIG.test(file.path));
  const list = (items: readonly string[]) => items.map((item) => item.trim()).join("; ") || "none";
  return [
    { check: "tests not deleted or rewritten", passed: weakened.length === 0, detail: list(weakened.map((f) => f.path)) },
    { check: "no tests skipped", passed: skips.length === 0, detail: list(skips) },
    { check: "no suppression comments", passed: suppressions.length === 0, detail: list(suppressions) },
    { check: "no scanner, lint or build config changes", passed: config.length === 0, detail: list(config.map((f) => f.path)) }
  ];
}

export interface TestRun {
  readonly exitCode: number;
  readonly passed: number;
  readonly output: string;
}

/** Runs `node --test` with no inherited secrets: the code under test was written by the fixer. */
export function runTests(dir: string): Promise<TestRun> {
  const env: NodeJS.ProcessEnv = {};
  for (const name of ["PATH", "SystemRoot", "WINDIR", "TEMP", "TMP", "HOME", "USERPROFILE"]) {
    if (process.env[name] !== undefined) env[name] = process.env[name];
  }
  return new Promise((done) => {
    execFile(
      process.execPath,
      ["--test", "--test-reporter=tap"],
      { cwd: dir, env, timeout: 300_000, maxBuffer: 20 * 1024 * 1024 },
      (error, stdout, stderr) => {
        done({
          exitCode: error ? (typeof error.code === "number" ? error.code : 1) : 0,
          passed: Number(/^# pass (\d+)/m.exec(stdout)?.[1] ?? 0),
          output: `${stdout}\n${stderr}`.trim().slice(-1500)
        });
      }
    );
  });
}

/** The target must be gone, and no rule may gain an issue in any file. */
export function compareIssues(target: Issue, before: readonly Issue[], after: readonly Issue[]): Check[] {
  const count = (issues: readonly Issue[]) => {
    const counts = new Map<string, number>();
    for (const issue of issues) {
      const id = `${issue.rule} in ${issue.file}`;
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return counts;
  };
  const old = count(before);
  const now = count(after);
  const id = `${target.rule} in ${target.file}`;
  const gone = (now.get(id) ?? 0) < (old.get(id) ?? 0);
  const added = [...now].filter(([key, n]) => n > (old.get(key) ?? 0)).map(([key]) => key);
  return [
    { check: "issue resolved in fresh scan", passed: gone, detail: `${id}: ${old.get(id) ?? 0} before, ${now.get(id) ?? 0} after` },
    { check: "no new issues in fresh scan", passed: added.length === 0, detail: added.join("; ") || "none" }
  ];
}

export async function judge(fix: FixResult, options: SkepticOptions): Promise<Verdict> {
  const { repo, runsDir, log } = options;
  const { issue, branch } = fix;
  const finish = async (verdict: Verdict) => {
    await writeAtomic(
      join(runsDir, "evidence", `${safeName(issue.key)}.json`),
      JSON.stringify({ ...verdict, judgedAt: new Date().toISOString() }, null, 2)
    );
    await log("skeptic.verdict", { issue: issue.key, verdict: verdict.verdict });
    return verdict;
  };

  if (fix.status === "needs_you") {
    return finish({
      verdict: "needs_you",
      issue,
      branch,
      checks: [{ check: "fixer produced a change", passed: false, detail: fix.reason }]
    });
  }

  const { base, head } = fix;
  const checks = inspectDiff(
    await git(repo, "diff", "--numstat", "--no-renames", base, head),
    await git(repo, "diff", "--unified=0", "--no-renames", "--no-ext-diff", "--text", base, head)
  );
  try {
    const baseDir = join(runsDir, "verify", "base");
    const headDir = join(runsDir, "verify", "head");
    await freshCheckout(repo, baseDir, base);
    await freshCheckout(repo, headDir, head);
    const before = await runTests(baseDir);
    if (before.exitCode !== 0 || before.passed === 0) {
      throw new Error(`Tests do not pass before the fix:\n${before.output}`);
    }
    const after = await runTests(headDir);
    checks.push({
      check: "tests pass, none lost",
      passed: after.exitCode === 0 && after.passed >= before.passed,
      detail: `exit ${after.exitCode}; ${before.passed} passed before, ${after.passed} after` +
        (after.exitCode === 0 ? "" : `\n${after.output}`)
    });
    // A clean tree for the scanner: test runs may have written files.
    await freshCheckout(repo, headDir, head);
    checks.push(...compareIssues(issue, await options.baselineIssues(), await options.scan(headDir)));
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    checks.push({ check: "verification could run", passed: false, detail });
    // A cheat found in the diff rejects the fix even when tests or the scan could not run.
    const cheated = checks.some((c) => !c.passed && c.check !== "verification could run");
    return finish({ verdict: cheated ? "rejected" : "needs_you", issue, branch, head, checks });
  }
  const verdict = checks.every((c) => c.passed) ? "fixed" : "rejected";
  return finish({ verdict, issue, branch, head, checks });
}
