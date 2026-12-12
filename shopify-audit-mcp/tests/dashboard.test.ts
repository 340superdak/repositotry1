import { mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { config } from "../src/config.js";
import { createDashboardServer } from "../src/dashboard/server.js";
import { claimTask } from "../src/seo/tasks.js";

let server: Server;
let base: string;

async function start(options = {}) {
  server = createDashboardServer(options);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const post = (p: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(base + p, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  config.dataDir = mkdtempSync(path.join(tmpdir(), "dash-test-"));
});

afterEach(async () => {
  await new Promise((resolve) => server?.close(resolve));
});

describe("dashboard server", () => {
  it("serves the page with a strict content security policy", async () => {
    await start();
    const res = await fetch(base + "/");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(await res.text()).toContain("Agent tasks");
  });

  it("runs an audit, then lists and approves tasks", async () => {
    await start();
    const audit = await (await post("/api/audit", {})).json();
    expect(audit.newTasks).toBeGreaterThan(0);

    const summary = await (await fetch(base + "/api/summary")).json();
    expect(summary.dataSource.searchConsole).toBe("mock");
    expect(summary.report.tasks.byStatus.pending).toBe(audit.newTasks);

    const pending = await (await fetch(base + "/api/tasks?status=pending")).json();
    const res = await post(`/api/tasks/${pending[0].id}/approve`, { reviewedBy: "gary", note: "go" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "approved", reviewedBy: "gary", reviewNote: "go" });

    const again = await post(`/api/tasks/${pending[0].id}/approve`, {});
    expect(again.status).toBe(409);
  });

  it("rejects a task with a note", async () => {
    await start();
    await post("/api/audit", {});
    const [task] = await (await fetch(base + "/api/tasks?status=pending")).json();
    const res = await post(`/api/tasks/${task.id}/reject`, { note: "not a fit" });
    expect(await res.json()).toMatchObject({ status: "rejected", reviewNote: "not a fit" });
  });

  it("can't reject a task an agent is working on", async () => {
    await start();
    await post("/api/audit", {});
    const [task] = await (await fetch(base + "/api/tasks?status=pending")).json();
    await post(`/api/tasks/${task.id}/approve`, {});
    await claimTask(task.id, "agent-1");
    expect((await post(`/api/tasks/${task.id}/reject`, {})).status).toBe(409);
  });

  it("requires a JSON content type on writes", async () => {
    await start();
    const res = await fetch(base + "/api/audit", { method: "POST", body: "{}" });
    expect(res.status).toBe(415);
  });

  it("validates inputs", async () => {
    await start();
    expect((await fetch(base + "/api/tasks?status=nope")).status).toBe(400);
    expect((await post("/api/audit", { lookbackDays: 0 })).status).toBe(400);
    expect((await post("/api/tasks/missing/approve", {})).status).toBe(404);
    const bad = await fetch(base + "/api/targets", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targets: [{ keyword: "x", path: "no-slash" }] }),
    });
    expect(bad.status).toBe(400);
  });

  it("saves target keywords", async () => {
    await start();
    const res = await fetch(base + "/api/targets", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targets: [{ keyword: "car show sign", path: "/products/sign" }, { keyword: "car show sign" }] }),
    });
    expect(await res.json()).toEqual([{ keyword: "car show sign", path: "/products/sign" }]);
  });

  it("enforces the token when one is set", async () => {
    await start({ token: "s3cret" });
    expect((await fetch(base + "/api/summary")).status).toBe(401);
    expect((await fetch(base + "/api/summary", { headers: { "x-dashboard-token": "wrong!" } })).status).toBe(401);
    expect((await fetch(base + "/api/summary", { headers: { "x-dashboard-token": "s3cret" } })).status).toBe(200);
    // The page itself loads without the token; it reads it from the URL hash.
    expect((await fetch(base + "/")).status).toBe(200);
  });
});
