import type { AgentTask, KeywordMetrics, RankingSnapshot } from "../types.js";
import { listSnapshots, listTasks } from "./store.js";

export interface KeywordMove {
  query: string;
  path: string;
  previousPosition: number;
  position: number;
  /** Positive = moved up (better). */
  change: number;
  impressions: number;
}

export interface SeoReport {
  snapshot?: { id: string; startDate: string; endDate: string };
  comparedTo?: { id: string; startDate: string; endDate: string };
  totals?: {
    clicks: number;
    impressions: number;
    ctr: number;
    /** Impression-weighted average position. */
    averagePosition: number;
    keywords: number;
    previous?: { clicks: number; impressions: number; averagePosition: number };
  };
  positionBuckets?: { top3: number; top10: number; top20: number; beyond20: number };
  topKeywords: KeywordMetrics[];
  strikingDistance: KeywordMetrics[];
  biggestGains: KeywordMove[];
  biggestDrops: KeywordMove[];
  tasks: {
    byStatus: Record<string, number>;
    openByType: Record<string, number>;
    nextUp: Array<Pick<AgentTask, "id" | "type" | "priority" | "status" | "title" | "estimatedMonthlyClicks">>;
  };
}

function totals(rows: KeywordMetrics[]) {
  const clicks = rows.reduce((n, r) => n + r.clicks, 0);
  const impressions = rows.reduce((n, r) => n + r.impressions, 0);
  const weighted = rows.reduce((n, r) => n + r.position * r.impressions, 0);
  return {
    clicks,
    impressions,
    ctr: impressions ? clicks / impressions : 0,
    averagePosition: impressions ? Number((weighted / impressions).toFixed(2)) : 0,
  };
}

function moves(current: RankingSnapshot, previous: RankingSnapshot): KeywordMove[] {
  const prev = new Map(previous.rows.map((r) => [`${r.query.toLowerCase()}|${r.path}`, r]));
  const out: KeywordMove[] = [];
  for (const r of current.rows) {
    const before = prev.get(`${r.query.toLowerCase()}|${r.path}`);
    if (!before) continue;
    out.push({
      query: r.query,
      path: r.path,
      previousPosition: before.position,
      position: r.position,
      change: Number((before.position - r.position).toFixed(1)),
      impressions: r.impressions,
    });
  }
  return out;
}

const summarize = (s: RankingSnapshot) => ({ id: s.id, startDate: s.startDate, endDate: s.endDate });

/** Dashboard summary from the saved snapshots and the agent task queue. */
export async function buildSeoReport(limit = 10): Promise<SeoReport> {
  const [snapshots, tasks] = await Promise.all([listSnapshots(), listTasks()]);
  const current = snapshots.at(-1);
  const previous = current ? snapshots.filter((s) => s.endDate < current.endDate).at(-1) : undefined;

  const byStatus: Record<string, number> = {};
  const openByType: Record<string, number> = {};
  for (const t of tasks) {
    byStatus[t.status] = (byStatus[t.status] ?? 0) + 1;
    if (t.status === "pending" || t.status === "approved" || t.status === "claimed") {
      openByType[t.type] = (openByType[t.type] ?? 0) + 1;
    }
  }
  const rank = { high: 0, medium: 1, low: 2 };
  const nextUp = tasks
    .filter((t) => t.status === "pending" || t.status === "approved")
    .sort(
      (a, b) =>
        rank[a.priority] - rank[b.priority] || b.estimatedMonthlyClicks - a.estimatedMonthlyClicks
    )
    .slice(0, limit)
    .map(({ id, type, priority, status, title, estimatedMonthlyClicks }) => ({
      id,
      type,
      priority,
      status,
      title,
      estimatedMonthlyClicks,
    }));

  const report: SeoReport = {
    topKeywords: [],
    strikingDistance: [],
    biggestGains: [],
    biggestDrops: [],
    tasks: { byStatus, openByType, nextUp },
  };
  if (!current) return report;

  const rows = current.rows;
  const t = totals(rows);
  const keywords = new Set(rows.map((r) => r.query.toLowerCase())).size;
  report.snapshot = summarize(current);
  report.totals = { ...t, keywords };
  if (previous) {
    const p = totals(previous.rows);
    report.comparedTo = summarize(previous);
    report.totals.previous = {
      clicks: p.clicks,
      impressions: p.impressions,
      averagePosition: p.averagePosition,
    };
    const m = moves(current, previous).filter((x) => x.impressions >= 50);
    report.biggestGains = m.filter((x) => x.change > 0).sort((a, b) => b.change - a.change).slice(0, limit);
    report.biggestDrops = m.filter((x) => x.change < 0).sort((a, b) => a.change - b.change).slice(0, limit);
  }

  report.positionBuckets = {
    top3: rows.filter((r) => r.position <= 3).length,
    top10: rows.filter((r) => r.position > 3 && r.position <= 10).length,
    top20: rows.filter((r) => r.position > 10 && r.position <= 20).length,
    beyond20: rows.filter((r) => r.position > 20).length,
  };
  report.topKeywords = [...rows].sort((a, b) => b.clicks - a.clicks).slice(0, limit);
  report.strikingDistance = rows
    .filter((r) => r.position > 7.5 && r.position <= 20)
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, limit);
  return report;
}
