import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { renderProbeMarkdown, renderProbeReport, runProbe, runProbeMatrix, type MatrixTarget, type ProbeFormat } from "./probe.js";

function argVal(args: string[], flag: string): string | undefined {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
}

async function runDemo(isJson: boolean, isMarkdown = false): Promise<void> {
  const server = http.createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          id: "chatcmpl_demo",
          choices: [{ message: { role: "assistant", content: "OK" } }],
        })
      );
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  try {
    const report = await runProbe({
      url: `http://127.0.0.1:${port}/v1/chat/completions`,
      format: "openai",
      model: "gpt-4o-mini",
      runs: 3,
      assertContains: "OK",
    });
    console.log(
      isJson
        ? JSON.stringify(report, null, 2)
        : isMarkdown
          ? renderProbeMarkdown([report])
          : renderProbeReport(report)
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes("-h") || args.includes("--help")) {
    console.log(`agentprobe v0.2.0 — LLM & AI Agent HTTP endpoint smoke-tester, latency profiler & contract validator

Usage:
  agentprobe <url> [--format openai|anthropic|ollama] [--model name] [--prompt text] [--api-key-env ENV_VAR] [--runs 3] [--max-p95-ms 1500] [--timeout-ms 15000] [--assert-contains text] [--expect-json] [--markdown] [--ci] [--json]
  agentprobe --matrix <targets.json> [--markdown] [--ci] [--json]
  agentprobe --demo [--markdown] [--json]`);
    return;
  }

  const isJson = args.includes("--json");
  const isMarkdown = args.includes("--markdown");
  if (args.includes("--demo")) {
    await runDemo(isJson, isMarkdown);
    return;
  }

  const matrixPath = argVal(args, "--matrix");
  if (matrixPath) {
    const targets = JSON.parse(fs.readFileSync(path.resolve(matrixPath), "utf8")) as MatrixTarget[];
    const reports = await runProbeMatrix(targets);
    console.log(
      isJson
        ? JSON.stringify(reports, null, 2)
        : isMarkdown
          ? renderProbeMarkdown(reports)
          : reports.map(renderProbeReport).join("\n\n")
    );
    if (args.includes("--ci") && reports.some((r) => !r.healthy)) {
      process.exitCode = 1;
    }
    return;
  }

  const flagsWithValues = new Set(["--format", "--model", "--prompt", "--api-key-env", "--runs", "--max-p95-ms", "--timeout-ms", "--assert-contains", "--matrix"]);
  const url = args.find((a, i) => !a.startsWith("-") && !flagsWithValues.has(args[i - 1] ?? ""));
  if (!url) {
    console.error("Error: provide target <url>, --matrix <targets.json>, or --demo");
    process.exitCode = 2;
    return;
  }

  const keyEnv = argVal(args, "--api-key-env");
  const apiKey = keyEnv ? process.env[keyEnv] : undefined;
  const runsRaw = argVal(args, "--runs");
  const timeoutRaw = argVal(args, "--timeout-ms");
  const maxP95Raw = argVal(args, "--max-p95-ms");

  const report = await runProbe({
    url,
    format: (argVal(args, "--format") ?? "openai") as ProbeFormat,
    model: argVal(args, "--model"),
    prompt: argVal(args, "--prompt"),
    apiKey,
    runs: runsRaw && Number.isFinite(Number(runsRaw)) ? Number(runsRaw) : 3,
    timeoutMs: timeoutRaw && Number.isFinite(Number(timeoutRaw)) ? Number(timeoutRaw) : 15_000,
    assertContains: argVal(args, "--assert-contains"),
    expectJson: args.includes("--expect-json"),
    maxP95Ms: maxP95Raw && Number.isFinite(Number(maxP95Raw)) ? Number(maxP95Raw) : undefined,
  });

  console.log(
    isJson
      ? JSON.stringify(report, null, 2)
      : isMarkdown
        ? renderProbeMarkdown([report])
        : renderProbeReport(report)
  );
  if (args.includes("--ci") && !report.healthy) {
    process.exitCode = 1;
  }
}

void main();
