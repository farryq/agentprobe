import http from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { renderProbeMarkdown, runProbe, runProbeMatrix } from "../src/index.js";

describe("agentprobe v0.2.0 — --max-p95-ms SLA gate, matrix & Markdown report", () => {
  it("enforces P95 latency SLA, probes a matrix, and renders Markdown summary table", async () => {
    const server = http.createServer((req, res) => {
      req.resume();
      req.on("end", () => {
        const delay = req.url === "/slow" ? 45 : 0;
        setTimeout(() => {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ choices: [{ message: { content: "OK" } }] }));
        }, delay);
      });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;

    try {
      const slow = await runProbe({
        url: `http://127.0.0.1:${port}/slow`,
        format: "openai",
        runs: 2,
        maxP95Ms: 10,
      });
      expect(slow.passedRuns).toBe(2);
      expect(slow.healthy).toBe(false); // breached P95 SLA

      const matrix = await runProbeMatrix([
        { url: `http://127.0.0.1:${port}/fast`, format: "openai", model: "gpt-4o-mini", runs: 2 },
        { url: `http://127.0.0.1:${port}/slow`, format: "openai", model: "gpt-4o", runs: 1, maxP95Ms: 200 },
      ]);
      expect(matrix).toHaveLength(2);
      expect(matrix.every((m) => m.healthy)).toBe(true);

      const md = renderProbeMarkdown(matrix);
      expect(md).toContain("### 🩺 agentprobe Report — PASS");
      expect(md).toContain("gpt-4o-mini");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
