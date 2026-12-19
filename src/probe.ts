export type ProbeFormat = "openai" | "anthropic" | "ollama";

export interface ProbeOptions {
  url: string;
  format?: ProbeFormat;
  model?: string;
  prompt?: string;
  apiKey?: string;
  headers?: Record<string, string>;
  runs?: number;
  timeoutMs?: number;
  assertContains?: string;
  expectJson?: boolean;
  maxP95Ms?: number;
}

export interface MatrixTarget {
  name?: string;
  url: string;
  format?: ProbeFormat;
  model?: string;
  prompt?: string;
  apiKeyEnv?: string;
  runs?: number;
  assertContains?: string;
  expectJson?: boolean;
  maxP95Ms?: number;
}

export interface ProbeRunResult {
  run: number;
  ok: boolean;
  status: number;
  latencyMs: number;
  textSnippet: string;
  error?: string;
}

export interface ProbeReport {
  url: string;
  format: ProbeFormat;
  model: string;
  totalRuns: number;
  passedRuns: number;
  failedRuns: number;
  successRatePct: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  maxLatencyMs: number;
  healthy: boolean;
  runs: ProbeRunResult[];
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function buildRequest(
  opts: Required<Pick<ProbeOptions, "format" | "model" | "prompt">> & { apiKey?: string; extraHeaders?: Record<string, string> }
): {
  headers: Record<string, string>;
  body: string;
} {
  const headers: Record<string, string> = { "content-type": "application/json", ...(opts.extraHeaders ?? {}) };

  if (opts.format === "anthropic") {
    if (opts.apiKey) headers["x-api-key"] = opts.apiKey;
    headers["anthropic-version"] = "2023-06-01";
    return {
      headers,
      body: JSON.stringify({
        model: opts.model,
        max_tokens: 64,
        messages: [{ role: "user", content: opts.prompt }],
      }),
    };
  }

  if (opts.format === "ollama") {
    return {
      headers,
      body: JSON.stringify({
        model: opts.model,
        prompt: opts.prompt,
        stream: false,
      }),
    };
  }

  // OpenAI compatible
  if (opts.apiKey) headers.authorization = `Bearer ${opts.apiKey}`;
  return {
    headers,
    body: JSON.stringify({
      model: opts.model,
      max_tokens: 64,
      messages: [{ role: "user", content: opts.prompt }],
    }),
  };
}

function extractText(data: unknown, format: ProbeFormat): { ok: boolean; text: string; error?: string } {
  if (typeof data !== "object" || data === null) {
    return { ok: false, text: "", error: "Response JSON is not an object." };
  }
  const obj = data as Record<string, unknown>;

  if (format === "anthropic") {
    if (Array.isArray(obj.content)) {
      const first = obj.content[0] as Record<string, unknown> | undefined;
      if (first && typeof first.text === "string") return { ok: true, text: first.text };
    }
    return { ok: false, text: "", error: "Missing Anthropic content[0].text field." };
  }

  if (format === "ollama") {
    if (typeof obj.response === "string") return { ok: true, text: obj.response };
    if (Array.isArray(obj.models)) return { ok: true, text: `${obj.models.length} model(s)` };
    return { ok: false, text: "", error: "Missing Ollama response/models field." };
  }

  // OpenAI chat completions / responses
  if (Array.isArray(obj.choices)) {
    const first = obj.choices[0] as Record<string, unknown> | undefined;
    const msg = first?.message as Record<string, unknown> | undefined;
    if (msg && typeof msg.content === "string") return { ok: true, text: msg.content };
    if (first && typeof first.text === "string") return { ok: true, text: first.text };
  }
  if (typeof obj.output_text === "string") {
    return { ok: true, text: obj.output_text };
  }
  return { ok: false, text: "", error: "Missing OpenAI choices[0].message.content field." };
}

export async function runProbe(options: ProbeOptions): Promise<ProbeReport> {
  const format: ProbeFormat = options.format ?? "openai";
  const model = options.model ?? (format === "anthropic" ? "claude-sonnet-4" : format === "ollama" ? "llama3.2" : "gpt-4o-mini");
  const prompt = options.prompt ?? 'Reply with exactly "OK".';
  const totalRuns = Math.max(1, options.runs ?? 3);
  const timeoutMs = options.timeoutMs ?? 15_000;

  const { headers, body } = buildRequest({
    format,
    model,
    prompt,
    apiKey: options.apiKey,
    extraHeaders: options.headers,
  });
  const runs: ProbeRunResult[] = [];

  for (let i = 1; i <= totalRuns; i++) {
    const start = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(options.url, {
        method: "POST",
        headers,
        body,
        signal: controller.signal,
      });
      const latencyMs = Date.now() - start;
      const rawText = await res.text();
      if (!res.ok) {
        runs.push({
          run: i,
          ok: false,
          status: res.status,
          latencyMs,
          textSnippet: rawText.slice(0, 80),
          error: `HTTP ${res.status}`,
        });
        continue;
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        runs.push({
          run: i,
          ok: false,
          status: res.status,
          latencyMs,
          textSnippet: rawText.slice(0, 80),
          error: "Invalid JSON response body.",
        });
        continue;
      }

      const extracted = extractText(parsed, format);
      if (!extracted.ok) {
        runs.push({
          run: i,
          ok: false,
          status: res.status,
          latencyMs,
          textSnippet: "",
          error: extracted.error,
        });
        continue;
      }

      if (options.expectJson) {
        try {
          JSON.parse(extracted.text);
        } catch {
          runs.push({
            run: i,
            ok: false,
            status: res.status,
            latencyMs,
            textSnippet: extracted.text.slice(0, 80),
            error: "Model text output is not valid JSON (--expect-json).",
          });
          continue;
        }
      }

      if (options.assertContains && !extracted.text.includes(options.assertContains)) {
        runs.push({
          run: i,
          ok: false,
          status: res.status,
          latencyMs,
          textSnippet: extracted.text.slice(0, 80),
          error: `Output did not contain expected substring "${options.assertContains}".`,
        });
        continue;
      }

      runs.push({
        run: i,
        ok: true,
        status: res.status,
        latencyMs,
        textSnippet: extracted.text.trim().replace(/\s+/g, " ").slice(0, 80),
      });
    } catch (err) {
      runs.push({
        run: i,
        ok: false,
        status: 0,
        latencyMs: Date.now() - start,
        textSnippet: "",
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      clearTimeout(timer);
    }
  }

  const passedRuns = runs.filter((r) => r.ok).length;
  const failedRuns = totalRuns - passedRuns;
  const latencies = runs.map((r) => r.latencyMs).sort((a, b) => a - b);
  const p95LatencyMs = percentile(latencies, 95);
  const withinSla = options.maxP95Ms === undefined || p95LatencyMs <= options.maxP95Ms;

  return {
    url: options.url,
    format,
    model,
    totalRuns,
    passedRuns,
    failedRuns,
    successRatePct: Number(((passedRuns / totalRuns) * 100).toFixed(1)),
    p50LatencyMs: percentile(latencies, 50),
    p95LatencyMs,
    maxLatencyMs: latencies.length > 0 ? latencies[latencies.length - 1] : 0,
    healthy: failedRuns === 0 && withinSla,
    runs,
  };
}

export async function runProbeMatrix(targets: MatrixTarget[]): Promise<ProbeReport[]> {
  const reports: ProbeReport[] = [];
  for (const t of targets) {
    const apiKey = t.apiKeyEnv ? process.env[t.apiKeyEnv] : undefined;
    reports.push(
      await runProbe({
        url: t.url,
        format: t.format,
        model: t.model,
        prompt: t.prompt,
        apiKey,
        runs: t.runs,
        assertContains: t.assertContains,
        expectJson: t.expectJson,
        maxP95Ms: t.maxP95Ms,
      })
    );
  }
  return reports;
}

export function renderProbeMarkdown(reports: ProbeReport[]): string {
  const allOk = reports.every((r) => r.healthy);
  const lines = [
    `### 🩺 agentprobe Report — ${allOk ? "PASS" : "FAIL"}`,
    "",
    `| Status | Format | Model | Endpoint | Success | P50 | P95 | Max |`,
    `| :---: | :--- | :--- | :--- | ---: | ---: | ---: | ---: |`,
  ];
  for (const r of reports) {
    const badge = r.healthy ? "✅" : "❌";
    lines.push(
      `| ${badge} | \`${r.format}\` | \`${r.model}\` | \`${r.url}\` | ${r.passedRuns}/${r.totalRuns} (${r.successRatePct}%) | ${r.p50LatencyMs}ms | ${r.p95LatencyMs}ms | ${r.maxLatencyMs}ms |`
    );
  }
  return lines.join("\n");
}

export function renderProbeReport(report: ProbeReport): string {
  const status = report.healthy ? "PASS" : "FAIL";
  const lines = [
    `agentprobe — ${status} | ${report.passedRuns}/${report.totalRuns} OK (${report.successRatePct}%) | ${report.format} · ${report.model}`,
    `  Latency: P50=${report.p50LatencyMs}ms · P95=${report.p95LatencyMs}ms · Max=${report.maxLatencyMs}ms`,
    "",
  ];
  for (const r of report.runs) {
    const tag = r.ok ? "OK  " : "FAIL";
    const detail = r.ok ? `"${r.textSnippet}"` : r.error ?? `HTTP ${r.status}`;
    lines.push(`  [${tag}] run #${r.run} (HTTP ${r.status}, ${r.latencyMs}ms) — ${detail}`);
  }
  return lines.join("\n");
}
