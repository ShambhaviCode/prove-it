// Test helper: runs the pipeline on fixtures. With CRASH=1 it hard-kills itself during the verification scan.
import { runPipeline } from "../src/pipeline.ts";
import { fixtureIssue, fixtureScan, honestWorker } from "./fixtures.ts";

const [repo, runsDir] = process.argv.slice(2) as [string, string];

const result = await runPipeline({
  repo,
  runsDir,
  worker: honestWorker,
  workerEnv: {},
  openIssues: async () => [fixtureIssue],
  scan: async (dir) => {
    if (process.env.CRASH === "1") process.kill(process.pid, "SIGKILL");
    return fixtureScan(dir);
  }
});
console.log(result.status);
