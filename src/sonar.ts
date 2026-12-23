export interface Issue {
  readonly key: string;
  readonly rule: string;
  readonly severity: string;
  readonly type: string;
  /** Path relative to the project root. */
  readonly file: string;
  readonly line: number;
  readonly message: string;
}

export interface SonarConfig {
  readonly hostUrl: string;
  readonly token: string;
  readonly organization?: string;
}

export function createSonarClient(config: SonarConfig) {
  let end = config.hostUrl.length;
  while (config.hostUrl[end - 1] === "/") end--;
  const base = config.hostUrl.slice(0, end);

  async function get<T>(path: string, params: Record<string, string>): Promise<T> {
    const url = new URL(`${base}${path}`);
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
    const response = await fetch(url, {
      headers: { authorization: `Bearer ${config.token}` },
      signal: AbortSignal.timeout(30_000)
    });
    if (!response.ok) throw new Error(`SonarQube ${path} returned HTTP ${response.status}`);
    return (await response.json()) as T;
  }

  return {
    async openIssues(projectKey: string): Promise<Issue[]> {
      type Page = { total: number; issues: Array<Record<string, unknown>> };
      const issues: Issue[] = [];
      for (let page = 1; page <= 20; page++) {
        const body = await get<Page>("/api/issues/search", {
          // Newer servers read `components`; SonarQube Cloud and older servers read `componentKeys`.
          components: projectKey,
          componentKeys: projectKey,
          resolved: "false",
          ...(config.organization ? { organization: config.organization } : {}),
          p: String(page),
          ps: "500"
        });
        for (const raw of body.issues) {
          const component = String(raw.component ?? "");
          issues.push({
            key: String(raw.key),
            rule: String(raw.rule),
            severity: String(raw.severity ?? ""),
            type: String(raw.type ?? ""),
            file: component.startsWith(`${projectKey}:`) ? component.slice(projectKey.length + 1) : component,
            line: Number(raw.line ?? 0),
            message: String(raw.message ?? "")
          });
        }
        if (body.issues.length === 0 || issues.length >= body.total) break;
      }
      return issues;
    },

    /** Waits until the server has processed an uploaded analysis. */
    async waitForAnalysis(taskId: string, timeoutMs = 300_000): Promise<void> {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const { task } = await get<{ task: { status: string } }>("/api/ce/task", { id: taskId });
        if (task.status === "SUCCESS") return;
        if (task.status === "FAILED" || task.status === "CANCELED") {
          throw new Error(`SonarQube analysis ${task.status.toLowerCase()}`);
        }
        await new Promise((done) => setTimeout(done, 2000));
      }
      throw new Error("SonarQube analysis did not finish in time");
    }
  };
}

export type SonarClient = ReturnType<typeof createSonarClient>;
