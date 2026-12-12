import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { config } from "../src/config.js";
import { MOCK_KEYWORD_METRICS, MOCK_PRODUCT_SEO_FACTS } from "../src/mocks/fixtures.js";
import { runSeoAudit } from "../src/seo/engine.js";
import { buildSeoReport } from "../src/seo/report.js";
import {
  DEFAULT_SEO_THRESHOLDS,
  evaluateSeoRules,
  expectedCtr,
  rankingDrop,
  type SeoContext,
} from "../src/seo/rules.js";
import { getTargetKeywords, listSnapshots, listTasks, setTargetKeywords } from "../src/seo/store.js";
import { approveTask, claimTask, completeTask, rejectTask, TaskStateError } from "../src/seo/tasks.js";
import type { KeywordMetrics } from "../src/types.js";

beforeEach(() => {
  config.dataDir = mkdtempSync(path.join(tmpdir(), "seo-test-"));
});

function ctx(overrides: Partial<SeoContext> = {}): SeoContext {
  return {
    rows: MOCK_KEYWORD_METRICS,
    targets: [],
    products: MOCK_PRODUCT_SEO_FACTS,
    windowDays: 28,
    thresholds: DEFAULT_SEO_THRESHOLDS,
    ...overrides,
  };
}

function row(query: string, p: string, impressions: number, position: number, clicks = 0): KeywordMetrics {
  return { query, path: p, url: `https://x.test${p}`, impressions, position, clicks, ctr: clicks / impressions };
}

describe("expectedCtr", () => {
  it("falls with position", () => {
    expect(expectedCtr(1)).toBeGreaterThan(expectedCtr(3));
    expect(expectedCtr(3)).toBeGreaterThan(expectedCtr(15));
    expect(expectedCtr(15)).toBeGreaterThan(expectedCtr(40));
  });
});

describe("SEO rules on the mock car show board data", () => {
  const drafts = evaluateSeoRules(
    ctx({
      targets: [
        { keyword: "classic car show display stand", path: "/products/display-stand" },
        { keyword: "car show registration board" },
      ],
    })
  );
  const byRule = (rule: string) => drafts.filter((d) => d.rule === rule);

  it("flags 'car show sign' as striking distance", () => {
    const hits = byRule("striking-distance");
    expect(hits.map((d) => d.keywords[0])).toContain("car show sign");
    expect(hits.every((d) => d.type === "on-page")).toBe(true);
  });

  it("doesn't flag a cannibalised query as striking distance too", () => {
    expect(byRule("striking-distance").map((d) => d.keywords[0])).not.toContain("car show placard");
  });

  it("flags low click-through on 'custom car show board' at position 3", () => {
    const hits = byRule("low-ctr");
    expect(hits).toHaveLength(1);
    expect(hits[0].keywords).toEqual(["custom car show board"]);
  });

  it("flags two pages competing for 'car show placard' and picks the better-ranked one", () => {
    const [hit] = byRule("cannibalisation");
    expect(hit.keywords).toEqual(["car show placard"]);
    expect(hit.targetPath).toBe("/products/car-show-placard");
    expect(hit.brief).toContain("/collections/car-show-boards");
  });

  it("turns home-page-only queries and unranked targets into content tasks", () => {
    const hits = byRule("content-gap");
    expect(hits.map((d) => d.keywords[0]).sort()).toEqual([
      "car show board ideas",
      "car show registration board",
    ]);
    expect(hits.every((d) => d.type === "content")).toBe(true);
  });

  it("flags the custom board's thin product fields as a product feed task", () => {
    const hits = byRule("weak-product-feed");
    expect(hits).toHaveLength(1);
    expect(hits[0].targetPath).toBe("/products/custom-car-show-board");
    expect(hits[0].evidence.join(" ")).toMatch(/meta description is empty/);
    expect(hits[0].evidence.join(" ")).toMatch(/2 of 3 images have no alt text/);
    expect(hits[0].keywords).toContain("car show display board");
  });

  it("sends the well-built display stand stuck at position 34 to backlinks", () => {
    const hits = byRule("authority-gap");
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ type: "backlinks", targetPath: "/products/display-stand" });
    expect(hits[0].priority).not.toBe("low"); // it's a target keyword
  });

  it("doesn't send a page with weak product fields to backlinks", () => {
    const d = evaluateSeoRules(
      ctx({ rows: [row("custom sign", "/products/custom-car-show-board", 500, 30)] })
    );
    expect(d.some((x) => x.rule === "authority-gap")).toBe(false);
    expect(d.some((x) => x.rule === "weak-product-feed")).toBe(true);
  });

  it("leaves healthy keywords alone", () => {
    const touched = drafts.flatMap((d) => d.keywords);
    expect(touched).not.toContain("car show boards");
  });

  it("gives every task a brief, evidence and a unique dedupe key", () => {
    expect(drafts.every((d) => d.brief.length > 50 && d.evidence.length > 0)).toBe(true);
    expect(new Set(drafts.map((d) => d.dedupeKey)).size).toBe(drafts.length);
  });
});

describe("rankingDrop", () => {
  it("flags a query that slipped 3+ positions", () => {
    const hits = rankingDrop(
      ctx({
        rows: [row("car show sign", "/p", 500, 9.5), row("steady", "/p", 500, 4.2)],
        previousRows: [row("car show sign", "/p", 500, 4.0), row("steady", "/p", 500, 4.0)],
      })
    );
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ type: "technical", keywords: ["car show sign"] });
  });

  it("does nothing without a previous snapshot", () => {
    expect(rankingDrop(ctx())).toEqual([]);
  });
});

describe("runSeoAudit", () => {
  it("saves a snapshot and drafts pending tasks, sorted by priority", async () => {
    const { report, tasks } = await runSeoAudit(28, { now: new Date("2026-12-11T00:00:00Z") });
    expect(tasks.length).toBeGreaterThan(5);
    expect(tasks.every((t) => t.status === "pending")).toBe(true);
    expect(report.taskIds).toEqual(tasks.map((t) => t.id));
    expect(await listSnapshots()).toHaveLength(1);

    const order = { high: 0, medium: 1, low: 2 };
    const ranks = tasks.map((t) => order[t.priority]);
    expect([...ranks].sort()).toEqual(ranks);
  });

  it("uses the mock target keywords when no target file exists", async () => {
    const { tasks } = await runSeoAudit(28);
    expect(tasks.some((t) => t.keywords.includes("car show registration board"))).toBe(true);
  });

  it("doesn't re-draft work that's already queued", async () => {
    const first = await runSeoAudit(28, { now: new Date("2026-12-11T00:00:00Z") });
    const second = await runSeoAudit(28, { now: new Date("2026-12-18T00:00:00Z") });
    expect(second.tasks).toHaveLength(0);
    expect(second.report.skippedDuplicates).toBe(first.tasks.length);
    expect(second.report.comparedToSnapshotId).toBeDefined();
  });

  it("re-drafts finished work if the problem is still there", async () => {
    const first = await runSeoAudit(28, { now: new Date("2026-12-11T00:00:00Z") });
    const t = first.tasks[0];
    await approveTask(t.id, "gary");
    await claimTask(t.id, "agent-1");
    await completeTask(t.id, "agent-1", "done", "Rewrote the page");
    const second = await runSeoAudit(28, { now: new Date("2026-12-18T00:00:00Z") });
    expect(second.tasks.map((x) => x.dedupeKey)).toEqual([t.dedupeKey]);
  });
});

describe("agent task lifecycle", () => {
  async function seed() {
    const { tasks } = await runSeoAudit(28);
    return tasks[0];
  }

  it("won't let an agent claim a task nobody approved", async () => {
    const t = await seed();
    await expect(claimTask(t.id, "agent-1")).rejects.toBeInstanceOf(TaskStateError);
  });

  it("approve -> claim -> complete", async () => {
    const t = await seed();
    await approveTask(t.id, "gary");
    const claimed = await claimTask(t.id, "content-agent");
    expect(claimed.status).toBe("claimed");
    await expect(claimTask(t.id, "other-agent")).rejects.toBeInstanceOf(TaskStateError);

    const done = await completeTask(t.id, "content-agent", "done", "Draft ready", "https://docs.test/1");
    expect(done).toMatchObject({ status: "done", resultUrl: "https://docs.test/1" });
  });

  it("only the claiming agent can complete a task", async () => {
    const t = await seed();
    await approveTask(t.id);
    await claimTask(t.id, "agent-a");
    await expect(completeTask(t.id, "agent-b", "done", "x")).rejects.toBeInstanceOf(TaskStateError);
  });

  it("a failed task can be approved again, and rejected tasks can't be claimed", async () => {
    const t = await seed();
    await approveTask(t.id);
    await claimTask(t.id, "agent-a");
    await completeTask(t.id, "agent-a", "failed", "Shopify timed out");
    const again = await approveTask(t.id, "gary");
    expect(again).toMatchObject({ status: "approved", claimedBy: undefined });

    await rejectTask(t.id, "gary", "not now");
    await expect(claimTask(t.id, "agent-a")).rejects.toBeInstanceOf(TaskStateError);
    expect((await listTasks()).find((x) => x.id === t.id)?.status).toBe("rejected");
  });
});

describe("target keywords", () => {
  it("dedupes and trims", async () => {
    await setTargetKeywords([
      { keyword: " Car Show Sign " },
      { keyword: "car show sign", path: "/x" },
      { keyword: "car show board", path: "/products/custom-car-show-board" },
    ]);
    expect(await getTargetKeywords()).toEqual([
      { keyword: "Car Show Sign" },
      { keyword: "car show board", path: "/products/custom-car-show-board" },
    ]);
  });
});

describe("buildSeoReport", () => {
  it("is empty but valid before any audit", async () => {
    const r = await buildSeoReport();
    expect(r.snapshot).toBeUndefined();
    expect(r.tasks.nextUp).toEqual([]);
  });

  it("summarises rankings and the task queue", async () => {
    await runSeoAudit(28);
    const r = await buildSeoReport();
    expect(r.totals?.keywords).toBe(7);
    expect(r.totals?.clicks).toBe(648);
    expect(r.positionBuckets).toEqual({ top3: 1, top10: 3, top20: 3, beyond20: 1 });
    expect(r.strikingDistance.map((x) => x.query)).toContain("car show sign");
    expect(r.tasks.byStatus.pending).toBeGreaterThan(0);
    expect(Object.keys(r.tasks.openByType).sort()).toEqual(
      ["backlinks", "content", "on-page", "product-feed"].sort()
    );
  });
});
