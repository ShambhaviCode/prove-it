import {
  AgentWorkflowRunner,
  defineWorkflow,
  inputStep,
  OmegaRuntime,
  outputStep,
  tool,
  toolStep,
  type AgentWorkflowCheckpoint,
  type JsonObject,
  type JsonValue
} from "@future-agi/omega-core";
import { join } from "node:path";
import { createLog, readJson, writeAtomic } from "./files.ts";
import { fixIssue, type FixResult, type WorkerCommand } from "./fixer.ts";
import { git } from "./git.ts";
import { renderReport } from "./report.ts";
import { pickIssue } from "./scout.ts";
import { judge, type Scan, type Verdict } from "./skeptic.ts";
import type { Issue } from "./sonar.ts";

export interface PipelineOptions {
  /** The git repository to fix. */
  readonly repo: string;
  readonly runsDir: string;
  readonly openIssues: () => Promise<Issue[]>;
  readonly scan: Scan;
  readonly worker: WorkerCommand;
  readonly workerEnv: Record<string, string>;
  readonly workerTimeoutMs?: number;
}

type Scouted = { base: string; issue: Issue | null };

const json = (value: unknown) => value as unknown as JsonObject;

export async function runPipeline(options: PipelineOptions) {
  const { repo, runsDir } = options;
  const log = createLog(join(runsDir, "night-shift.log"));
  const checkpointFile = join(runsDir, "checkpoint.json");
  const reportFile = join(runsDir, "report.html");

  const scout = tool({
    name: "scout",
    description: "Pick one low-risk open SonarQube issue.",
    inputSchema: {},
    execute: async () => {
      const base = await git(repo, "rev-parse", "HEAD");
      const issues = await options.openIssues();
      const issue = pickIssue(issues) ?? null;
      await log("scout.finished", { open: issues.length, picked: issue?.key ?? null });
      return json({ base, issue });
    }
  });

  const fix = tool({
    name: "fixer",
    description: "Fix the picked issue in its own git worktree.",
    inputSchema: { scouted: { type: "object" } },
    execute: async ({ scouted }) => {
      const { base, issue } = scouted as unknown as Scouted;
      if (!issue) return json({ result: null });
      const result = await fixIssue(issue, base, {
        repo,
        runsDir,
        log,
        worker: options.worker,
        env: options.workerEnv,
        timeoutMs: options.workerTimeoutMs ?? 20 * 60_000
      });
      return json({ result });
    }
  });

  const skeptic = tool({
    name: "skeptic",
    description: "Verify the fix independently.",
    inputSchema: { fixed: { type: "object" } },
    execute: async ({ fixed }) => {
      const { result } = fixed as unknown as { result: FixResult | null };
      if (!result) return json({ verdicts: [] });
      const verdict = await judge(result, {
        repo,
        runsDir,
        log,
        baselineIssues: options.openIssues,
        scan: options.scan
      });
      return json({ verdicts: [verdict] });
    }
  });

  const reporter = tool({
    name: "reporter",
    description: "Write the morning report.",
    inputSchema: { judged: { type: "object" } },
    execute: async ({ judged }) => {
      const { verdicts } = judged as unknown as { verdicts: Verdict[] };
      const notes = verdicts.length === 0 ? ["No open issue matched the low-risk rules."] : [];
      await writeAtomic(reportFile, renderReport(verdicts, notes));
      await log("reporter.written", { report: reportFile });
      return json({ report: reportFile, verdicts });
    }
  });

  const { workflow, tools } = defineWorkflow({
    name: "Prove It",
    steps: [
      inputStep("start"),
      toolStep("scout", scout, { arguments: {} }),
      toolStep("fixer", fix, { arguments: { scouted: "{{nodes.scout.content}}" } }),
      toolStep("skeptic", skeptic, { arguments: { fixed: "{{nodes.fixer.content}}" } }),
      toolStep("reporter", reporter, { arguments: { judged: "{{nodes.skeptic.content}}" } }),
      outputStep("done")
    ]
  });

  const runtime = new OmegaRuntime();
  for (const definition of tools) runtime.tools.register(definition);
  const runner = new AgentWorkflowRunner({
    runtime,
    // Every step checks what already exists, so re-running one on resume is safe.
    journal: false,
    onEvent: async (event) => {
      if (event.kind === "workflow.checkpointed") {
        await writeAtomic(checkpointFile, JSON.stringify(event.checkpoint));
        await log("workflow.checkpointed", {
          phase: event.checkpoint?.phase,
          completed: event.checkpoint?.completedNodeIds
        });
      }
    }
  });

  const checkpoint = await readJson<AgentWorkflowCheckpoint>(checkpointFile);
  if (checkpoint?.phase === "finished") {
    await log("run.already_finished", { checkpoint: checkpoint.id });
    return { status: "already_finished" as const, report: reportFile };
  }
  const input = { input: { repo } };
  if (checkpoint) await log("run.resumed", { checkpoint: checkpoint.id });
  else await log("run.started", { repo });
  const run = checkpoint
    ? await runner.resume(workflow, { input: checkpoint.state.input as JsonValue }, { checkpoint })
    : await runner.run(workflow, input);

  if (run.status !== "succeeded") {
    const reason = JSON.stringify(run.output);
    await writeAtomic(reportFile, renderReport([], [`The run ${run.status}: ${reason}`]));
  }
  await log("run.ended", { status: run.status });
  return { status: run.status, report: reportFile };
}
