import http from "node:http";
import type { AddressInfo } from "node:net";
import { renderProbeReport, runProbe, type ProbeFormat } from "./probe.js";

function argVal(args: string[], flag: string): string | undefined {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
}

async function runDemo(isJson: boolean): Promise<void> {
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
    console.log(isJson ? JSON.stringify(report, null, 2) : renderProbeReport(report));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes("-h") || args.includes("--help")) {
    console.log(`agentprobe v0.1.0 — LLM & AI Agent HTTP endpoint smoke-tester, latency profiler & contract validator

Usage:
  agentprobe <url> [--format openai|anthropic|ollama] [--model name] [--prompt text] [--api-key-env ENV_VAR] [--runs 3] [--timeout-ms 15000] [--assert-contains text] [--expect-json] [--ci] [--json]
  agentprobe --demo [--json]`);
    return;
  }

  const isJson = args.includes("--json");
  if (args.includes("--demo")) {
    await runDemo(isJson);
    return;
  }

  const flagsWithValues = new Set(["--format", "--model", "--prompt", "--api-key-env", "--runs", "--timeout-ms", "--assert-contains"]);
  const url = args.find((a, i) => !a.startsWith("-") && !flagsWithValues.has(args[i - 1] ?? ""));
  if (!url) {
    console.error("Error: provide target <url> or --demo");
    process.exitCode = 2;
    return;
  }

  const keyEnv = argVal(args, "--api-key-env");
  const apiKey = keyEnv ? process.env[keyEnv] : undefined;
  const runsRaw = argVal(args, "--runs");
  const timeoutRaw = argVal(args, "--timeout-ms");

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
  });

  console.log(isJson ? JSON.stringify(report, null, 2) : renderProbeReport(report));
  if (args.includes("--ci") && !report.healthy) {
    process.exitCode = 1;
  }
}

void main();
