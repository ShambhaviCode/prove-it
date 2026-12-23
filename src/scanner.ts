import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Scan } from "./skeptic.ts";
import type { SonarClient, SonarConfig } from "./sonar.ts";

const SCANNER = fileURLToPath(new URL("../node_modules/@sonar/scan/bin/sonar-scanner.js", import.meta.url));

/** Uploads one analysis of `dir` under `projectKey` and waits until the server has processed it. */
export async function analyse(
  dir: string,
  projectKey: string,
  config: SonarConfig,
  client: SonarClient
): Promise<void> {
  const args = [
    `-Dsonar.host.url=${config.hostUrl}`,
    `-Dsonar.projectKey=${projectKey}`,
    "-Dsonar.sources=src",
    "-Dsonar.tests=test",
    ...(config.organization ? [`-Dsonar.organization=${config.organization}`] : [])
  ];
  // The token goes in the environment, so it never shows in a process list or a log.
  const env = { ...process.env, SONAR_TOKEN: config.token };
  await new Promise<void>((done, fail) => {
    execFile(
      process.execPath,
      [SCANNER, ...args],
      { cwd: dir, env, timeout: 10 * 60_000, maxBuffer: 20 * 1024 * 1024 },
      (error, stdout) =>
        error ? fail(new Error(`Scanner failed: ${stdout.slice(-800)}`)) : done()
    );
  });
  const report = await readFile(join(dir, ".scannerwork", "report-task.txt"), "utf8");
  const taskId = /^ceTaskId=(.+)$/m.exec(report)?.[1]?.trim();
  if (!taskId) throw new Error("Scanner did not report an analysis task id");
  await client.waitForAnalysis(taskId);
}

/** The skeptic's scan: a separate project, so it never overwrites the baseline. */
export function verificationScan(projectKey: string, config: SonarConfig, client: SonarClient): Scan {
  return async (dir) => {
    const key = `${projectKey}-verify`;
    await analyse(dir, key, config, client);
    return client.openIssues(key);
  };
}
