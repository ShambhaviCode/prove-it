import { existsSync } from "node:fs";
import { cp, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { git } from "./git.ts";

const FIXTURE = fileURLToPath(new URL("../fixtures/demo-target", import.meta.url));

/** Creates the demo repository to fix, once. A second call leaves it as it is. */
export async function ensureDemoRepo(dir: string): Promise<void> {
  if (existsSync(join(dir, ".git"))) {
    if ((await git(dir, "rev-list", "--all", "--count")) !== "0") return;
  }
  await mkdir(dir, { recursive: true });
  await cp(FIXTURE, dir, { recursive: true });
  await git(dir, "init", "-b", "demo");
  await git(dir, "add", "-A");
  await git(dir, "-c", "user.name=Prove It", "-c", "user.email=prove-it@localhost", "commit", "-m", "Demo project");
}
