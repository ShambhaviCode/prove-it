import { execFile } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

export async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run("git", args, { cwd, maxBuffer: 20 * 1024 * 1024 });
  return stdout.trim();
}

async function branchExists(repo: string, branch: string): Promise<boolean> {
  return (await git(repo, "branch", "--list", branch)) !== "";
}

const samePath = (a: string, b: string) => {
  const normal = (p: string) => {
    const full = existsSync(p) ? realpathSync.native(p) : resolve(p);
    return process.platform === "win32" ? full.toLowerCase() : full;
  };
  return normal(a) === normal(b);
};

async function hasWorktree(repo: string, dir: string): Promise<boolean> {
  const list = await git(repo, "worktree", "list", "--porcelain");
  return list
    .split("\n")
    .some((line) => line.startsWith("worktree ") && samePath(line.slice("worktree ".length).trim(), dir));
}

/** Reuses an existing worktree or branch; creates only what is missing. */
export async function ensureWorktree(repo: string, dir: string, branch: string, base: string): Promise<void> {
  if (branch === "main" || branch === "master") throw new Error(`Refusing to work on ${branch}`);
  await git(repo, "worktree", "prune");
  if (await hasWorktree(repo, dir)) {
    const current = await git(dir, "branch", "--show-current");
    if (current !== branch) throw new Error(`Worktree ${dir} is on "${current}", expected "${branch}"`);
    return;
  }
  await mkdir(dirname(dir), { recursive: true });
  if (await branchExists(repo, branch)) await git(repo, "worktree", "add", dir, branch);
  else await git(repo, "worktree", "add", "-b", branch, dir, base);
}

/** A clean checkout of one commit, rebuilt on every call so nothing left in it counts. */
export async function freshCheckout(repo: string, dir: string, commit: string): Promise<void> {
  await git(repo, "worktree", "prune");
  if (await hasWorktree(repo, dir)) await git(repo, "worktree", "remove", "--force", dir);
  await mkdir(dirname(dir), { recursive: true });
  await git(repo, "worktree", "add", "--detach", dir, commit);
}
