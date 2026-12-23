import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

/** Write to a .tmp file, then rename, so a kill mid-write keeps the previous file whole. */
export async function writeAtomic(file: string, contents: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(`${file}.tmp`, contents);
  await rename(`${file}.tmp`, file);
}

export async function readJson<T>(file: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

export type Log = (event: string, detail?: Record<string, unknown>) => Promise<void>;

/** One JSON line per event, stamped when it is written. Call only after the thing happened. */
export function createLog(file: string): Log {
  return async (event, detail = {}) => {
    await mkdir(dirname(file), { recursive: true });
    await appendFile(file, `${JSON.stringify({ time: new Date().toISOString(), event, ...detail })}\n`);
  };
}
