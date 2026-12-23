import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ensureDemoRepo } from "./demo.ts";
import { createLog } from "./files.ts";
import { TIRION_WORKER, workerEnv } from "./fixer.ts";
import { runPipeline } from "./pipeline.ts";
import { analyse, verificationScan } from "./scanner.ts";
import { createSonarClient } from "./sonar.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const envFile = join(root, ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const { SONAR_HOST_URL, SONAR_TOKEN, SONAR_PROJECT_KEY, SONAR_ORGANIZATION } = process.env;
if (!SONAR_HOST_URL || !SONAR_TOKEN || !SONAR_PROJECT_KEY) {
  console.error("Set SONAR_HOST_URL, SONAR_TOKEN and SONAR_PROJECT_KEY in .env (see .env.example).");
  process.exit(2);
}

const config = { hostUrl: SONAR_HOST_URL, token: SONAR_TOKEN, organization: SONAR_ORGANIZATION || undefined };
const client = createSonarClient(config);
const runsDir = join(root, "runs");
const repo = join(runsDir, "demo-target");
// Omega keeps its key and state here (ignored by git) unless you set OMEGA_HOME yourself.
process.env.OMEGA_HOME ??= join(runsDir, ".omega");
const log = createLog(join(runsDir, "night-shift.log"));

await ensureDemoRepo(repo);
// Analyse the baseline only for a new run; a resumed run keeps the one it started from.
if (!existsSync(join(runsDir, "checkpoint.json"))) {
  await analyse(repo, SONAR_PROJECT_KEY, config, client);
  await log("baseline.analysed", { project: SONAR_PROJECT_KEY });
}

const result = await runPipeline({
  repo,
  runsDir,
  worker: TIRION_WORKER,
  workerEnv: workerEnv(process.env),
  openIssues: () => client.openIssues(SONAR_PROJECT_KEY),
  scan: verificationScan(SONAR_PROJECT_KEY, config, client)
});
console.log(`${result.status}: ${result.report}`);
if (result.status === "failed") process.exitCode = 1;
