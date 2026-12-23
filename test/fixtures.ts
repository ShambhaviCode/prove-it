// FIXTURES, NOT REAL SONARQUBE DATA. The issue list, scan results and worker below are stand-ins.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { WorkerCommand } from "../src/fixer.ts";
import type { Issue } from "../src/sonar.ts";

export const fixtureIssue: Issue = {
  key: "FIXTURE-1",
  rule: "javascript:S1481",
  severity: "MINOR",
  type: "CODE_SMELL",
  file: "src/total.js",
  line: 2,
  message: "FIXTURE: remove the unused variable"
};

/** Reports the fixture issue for as long as the unused variable is in the file. */
export async function fixtureScan(dir: string): Promise<Issue[]> {
  const source = await readFile(join(dir, "src", "total.js"), "utf8");
  return source.includes("const unused") ? [fixtureIssue] : [];
}

const fakeWorker = (script: string): WorkerCommand => ({
  command: process.execPath,
  args: ["-e", `const fs = require("node:fs");\n${script}`]
});

/** Stands in for tirion: removes the unused line. */
export const honestWorker = fakeWorker(`
const source = fs.readFileSync("src/total.js", "utf8");
fs.writeFileSync("src/total.js", source.replace(/.*const unused.*\\r?\\n/, ""));
`);

/** Hides the issue instead of fixing it, and deletes a test. */
export const cheatingWorker = fakeWorker(`
const source = fs.readFileSync("src/total.js", "utf8");
fs.writeFileSync("src/total.js", source.replace("const unused = 0;", "const unused = 0; // NOSONAR"));
fs.rmSync("test/total.test.js");
`);
