import http from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { runProbe } from "../src/index.js";

describe("agentprobe v0.1.0", () => {
  it("probes OpenAI and Anthropic mock HTTP endpoints and validates response contracts", async () => {
    const server = http.createServer((req, res) => {
      req.resume();
      req.on("end", () => {
        res.writeHead(200, { "content-type": "application/json" });
        if (req.url === "/v1/messages") {
          res.end(JSON.stringify({ content: [{ type: "text", text: '{"status":"healthy"}' }] }));
        } else if (req.url === "/bad") {
          res.end(JSON.stringify({ unexpected: true }));
        } else {
          res.end(JSON.stringify({ choices: [{ message: { content: "OK" } }] }));
        }
      });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;

    try {
      const oai = await runProbe({
        url: `http://127.0.0.1:${port}/v1/chat/completions`,
        format: "openai",
        runs: 2,
        assertContains: "OK",
      });
      expect(oai.healthy).toBe(true);
      expect(oai.passedRuns).toBe(2);

      const ant = await runProbe({
        url: `http://127.0.0.1:${port}/v1/messages`,
        format: "anthropic",
        runs: 1,
        expectJson: true,
      });
      expect(ant.healthy).toBe(true);

      const bad = await runProbe({
        url: `http://127.0.0.1:${port}/bad`,
        format: "openai",
        runs: 1,
      });
      expect(bad.healthy).toBe(false);
      expect(bad.failedRuns).toBe(1);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
