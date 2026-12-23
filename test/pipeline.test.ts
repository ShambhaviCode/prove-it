// Every SonarQube result and worker here is a labelled fixture (see fixtures.ts). Git, Omega and the tests run for real.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ensureDemoRepo } from "../src/demo.ts";
import { workerEnv } from "../src/fixer.ts";
import { git } from "../src/git.ts";
import { runPipeline } from "../src/pipeline.ts";
import { renderReport } from "../src/report.ts";
import { pickIssue } from "../src/scout.ts";
import { inspectDiff } from "../src/skeptic.ts";
import { cheatingWorker, fixtureIssue, fixtureScan, honestWorker } from "./fixtures.ts";

const temps: string[] = [];
after(async () => {
  for (const dir of temps) await rm(dir, { recursive: true, force: true });
});

async function workspace() {
  const dir = await mkdtemp(join(tmpdir(), "prove-it-"));
  temps.push(dir);
  const repo = join(dir, "repo");
  const runsDir = join(dir, "runs");
  // Keep Omega's key out of the real home folder; child processes inherit this.
  process.env.OMEGA_HOME = join(dir, "omega-home");
  process.env.OMEGA_STORE_KEY = randomBytes(32).toString("base64");
  await ensureDemoRepo(repo);
  await git(repo, "config", "user.name", "Fixture");
  await git(repo, "config", "user.email", "fixture@localhost");
  return { repo, runsDir };
}

const events = async (runsDir: string) =>
  (await readFile(join(runsDir, "night-shift.log"), "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as { time: string; event: string; verdict?: string });

const options = (repo: string, runsDir: string) => ({
  repo,
  runsDir,
  workerEnv: {},
  openIssues: async () => [fixtureIssue],
  scan: fixtureScan
});

test("scout picks only low-risk issues outside tests", () => {
  const bug = { ...fixtureIssue, key: "bug", type: "BUG" };
  const major = { ...fixtureIssue, key: "major", severity: "MAJOR" };
  const inTest = { ...fixtureIssue, key: "test", file: "test/total.test.js" };
  assert.equal(pickIssue([bug, major, inTest]), undefined);
  assert.equal(pickIssue([bug, fixtureIssue])?.key, "FIXTURE-1");
});

test("scout takes S7773 only where the fix cannot change behaviour", () => {
  const issue = { ...fixtureIssue, rule: "javascript:S7773" };
  assert.ok(pickIssue([{ ...issue, message: "Prefer `Number.parseInt` over `parseInt`." }]));
  assert.equal(pickIssue([{ ...issue, message: "Prefer `Number.isNaN` over `isNaN`." }]), undefined);
});

test("the fixer's environment never includes Sonar secrets", () => {
  const env = workerEnv({ PATH: "p", SONAR_TOKEN: "t", OTHER_SECRET: "s" }, ["SONAR_TOKEN"]);
  assert.deepEqual(env, { PATH: "p" });
});

test("diff checks catch deleted tests, suppressions, skips and config changes", () => {
  const checks = inspectDiff(
    "0\t9\ttest/a.test.js\n1\t1\tsonar-project.properties",
    "+x() // NOSONAR\n+test.skip(\"a\")"
  );
  assert.equal(checks.filter((check) => !check.passed).length, 4);
});

test("report sections are ordered and escaped", () => {
  const html = renderReport([], ["<script>"]);
  assert.ok(html.indexOf("Needs you") < html.indexOf("Rejected"));
  assert.ok(html.indexOf("Rejected") < html.indexOf("Fixed"));
  assert.ok(!html.includes("<script>"));
});

test("the demo project has a test script for the fixer to run", async () => {
  const { repo } = await workspace();
  const manifest = JSON.parse(await readFile(join(repo, "package.json"), "utf8"));
  assert.equal(manifest.scripts?.test, "node --test");
});

test("a real fix is verified, and a second run changes nothing", async () => {
  const { repo, runsDir } = await workspace();
  const start = await git(repo, "rev-parse", "HEAD");
  const first = await runPipeline({ ...options(repo, runsDir), worker: honestWorker });
  assert.equal(first.status, "succeeded", await readFile(first.report, "utf8"));
  const evidence = JSON.parse(await readFile(join(runsDir, "evidence", "FIXTURE-1.json"), "utf8"));
  assert.equal(evidence.verdict, "fixed", JSON.stringify(evidence.checks));
  const branch = await git(repo, "rev-parse", "prove-it/FIXTURE-1");

  const second = await runPipeline({ ...options(repo, runsDir), worker: honestWorker });
  assert.equal(second.status, "already_finished");
  assert.equal(await git(repo, "rev-parse", "prove-it/FIXTURE-1"), branch);
  assert.equal(await git(repo, "rev-parse", "HEAD"), start);
});

test("a cheating fix is rejected", async () => {
  const { repo, runsDir } = await workspace();
  await runPipeline({ ...options(repo, runsDir), worker: cheatingWorker });
  const evidence = JSON.parse(await readFile(join(runsDir, "evidence", "FIXTURE-1.json"), "utf8"));
  assert.equal(evidence.verdict, "rejected");
});

test("killed mid-run, a restart resumes without redoing finished steps", async () => {
  const { repo, runsDir } = await workspace();
  const child = fileURLToPath(new URL("./crash-child.ts", import.meta.url));
  const launch = (crash: string) =>
    spawnSync(process.execPath, [child, repo, runsDir], {
      env: { ...process.env, CRASH: crash },
      encoding: "utf8",
      timeout: 240_000
    });

  const crashed = launch("1");
  assert.equal(crashed.error, undefined, "the child did not finish in time");
  assert.notEqual(crashed.status, 0, crashed.stderr);
  assert.ok(!(await events(runsDir)).some((e) => e.event === "skeptic.verdict"));

  const resumed = launch("0");
  assert.equal(resumed.status, 0, resumed.stderr);
  const log = await events(runsDir);
  const count = (name: string) => log.filter((e) => e.event === name).length;
  assert.equal(count("run.resumed"), 1);
  assert.equal(count("scout.finished"), 1);
  assert.equal(count("fixer.started"), 1);
  assert.equal(count("fixer.committed"), 1);
  assert.equal(log.find((e) => e.event === "skeptic.verdict")?.verdict, "fixed");
});
