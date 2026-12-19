import http from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { runProbe } from "../src/probe.js";

describe("agentprobe v0.3.0 custom headers", () => {
  it("forwards custom auth headers to probed endpoint", async () => {
    let seenHeader: string | undefined;
    const server = http.createServer((req, res) => {
      seenHeader = req.headers["x-custom-auth"] as string | undefined;
      req.resume();
      req.on("end", () => {
        if (seenHeader !== "secret-123") {
          res.writeHead(401);
          res.end("unauthorized");
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: "OK" } }] }));
      });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    try {
      const report = await runProbe({
        url: `http://127.0.0.1:${port}/v1/chat/completions`,
        runs: 1,
        headers: { "x-custom-auth": "secret-123" },
        assertContains: "OK",
      });
      expect(seenHeader).toBe("secret-123");
      expect(report.healthy).toBe(true);
      expect(report.passedRuns).toBe(1);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
