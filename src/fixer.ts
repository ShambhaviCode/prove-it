import {
  createShellSubagentProfile,
  FileSubagentSessionStore,
  LocalSandbox,
  SubagentSupervisor
} from "@future-agi/omega-core";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import type { Log } from "./files.ts";
import { ensureWorktree, git } from "./git.ts";
import type { Issue } from "./sonar.ts";

export interface WorkerCommand {
  readonly command: string;
  readonly args: readonly string[];
}

export const TIRION_WORKER: WorkerCommand = {
  command: "tirion",
  args: [
    "--prompt",
    "Complete the task given on stdin",
    "--prompt-permission-mode",
    "fail-on-ask",
    "--format",
    "result-json"
  ]
};

/** What tirion needs to start and find its own sign-in on Windows, macOS and Linux. Nothing else. */
const WORKER_ENV = [
  "PATH",
  "PATHEXT",
  "ComSpec",
  "SystemRoot",
  "SystemDrive",
  "WINDIR",
  "HOME",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "ProgramData",
  "ProgramFiles",
  "TIRION_HOME"
];

export function workerEnv(
  source: NodeJS.ProcessEnv,
  extra: readonly string[] = []
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of [...WORKER_ENV, ...extra]) {
    if (name.toUpperCase().startsWith("SONAR")) continue;
    const value = source[name];
    if (value !== undefined) env[name] = value;
  }
  return env;
}

export type FixResult =
  | { status: "committed"; issue: Issue; branch: string; base: string; head: string }
  | { status: "needs_you"; issue: Issue; branch: string; reason: string };

export interface FixerOptions {
  readonly repo: string;
  readonly runsDir: string;
  readonly worker: WorkerCommand;
  readonly env: Record<string, string>;
  readonly timeoutMs: number;
  readonly log: Log;
}

export const safeName = (key: string) => key.replace(/[^A-Za-z0-9_-]/g, "-");

export function taskFor(issue: Issue): string {
  return [
    "Fix exactly one SonarQube issue in this repository.",
    `Rule: ${issue.rule}`,
    `File: ${issue.file}`,
    `Line: ${issue.line}`,
    `Message: ${issue.message}`,
    "Make the smallest change that resolves it without changing behaviour.",
    "Do not edit or delete tests, or configuration. Do not add NOSONAR or any other suppression comment.",
    "Do not commit or push."
  ].join("\n");
}

export async function fixIssue(issue: Issue, base: string, options: FixerOptions): Promise<FixResult> {
  const { repo, runsDir, log } = options;
  const branch = `prove-it/${safeName(issue.key)}`;
  const dir = join(runsDir, "worktrees", safeName(issue.key));
  const committed = (head: string): FixResult => ({ status: "committed", issue, branch, base, head });
  const needsYou = async (reason: string): Promise<FixResult> => {
    await log("fixer.needs_you", { issue: issue.key, reason });
    return { status: "needs_you", issue, branch, reason };
  };

  await ensureWorktree(repo, dir, branch, base);
  const existing = await git(dir, "rev-parse", "HEAD");
  if (existing !== base) {
    await log("fixer.reused_commit", { issue: issue.key, branch, head: existing });
    return committed(existing);
  }

  const store = new FileSubagentSessionStore(join(runsDir, "subagent-sessions.json"));
  const supervisor = new SubagentSupervisor({ store, supervisorId: "prove-it" });
  try {
    await supervisor.sweepStaleSessions("Prove It restarted");
    const earlier = (await supervisor.list()).find(
      (session) => session.metadata?.issueKey === issue.key && session.status === "succeeded"
    );
    if (!earlier) {
      const root = realpathSync(dir);
      const profile = createShellSubagentProfile({
        id: "tirion-fixer",
        name: "Tirion fixer",
        command: options.worker.command,
        args: options.worker.args,
        env: options.env,
        timeoutMs: options.timeoutMs
      });
      const sandbox = new LocalSandbox({
        mode: "local",
        root,
        inheritEnv: false,
        maxOutputBytes: 10 * 1024 * 1024
      });
      const started = await supervisor.start({
        task: taskFor(issue),
        profile,
        sandbox,
        metadata: { issueKey: issue.key }
      });
      await log("fixer.started", { issue: issue.key, session: started.id, branch });
      const session = await supervisor.wait(started.id);
      await log("fixer.finished", {
        issue: issue.key,
        session: session.id,
        status: session.status,
        exitCode: session.result?.exitCode
      });
      if (session.status !== "succeeded") {
        const output = session.result?.stderr || session.result?.stdout || session.error || "";
        return needsYou(`Fixer ${session.status}: ${output.slice(-600).trim()}`);
      }
    }
  } finally {
    supervisor.dispose();
  }

  await git(dir, "add", "-A", "--", ".", ":(exclude).tirion");
  if ((await git(dir, "diff", "--cached", "--name-only")) === "") {
    // The fixer may have committed on its own despite the instruction.
    const head = await git(dir, "rev-parse", "HEAD");
    return head === base ? needsYou("Fixer finished without changing any file") : committed(head);
  }
  await git(dir, "commit", "-m", `Fix ${issue.rule} in ${issue.file}`);
  const head = await git(dir, "rev-parse", "HEAD");
  await log("fixer.committed", { issue: issue.key, branch, head });
  return committed(head);
}
