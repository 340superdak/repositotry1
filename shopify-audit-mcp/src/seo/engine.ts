import { randomUUID } from "node:crypto";
import { fetchKeywordMetrics } from "../clients/gsc.js";
import { fetchProductSeoFacts } from "../clients/shopify.js";
import type { AgentTask, KeywordMetrics, SeoAuditReport } from "../types.js";
import { DEFAULT_SEO_THRESHOLDS, evaluateSeoRules, type SeoThresholds } from "./rules.js";
import {
  addTasks,
  getTargetKeywords,
  listTasks,
  previousSnapshot,
  saveSeoAudit,
  saveSnapshot,
} from "./store.js";

/** A rejected task stays suppressed this long before an audit may draft it again. */
const REJECTION_COOLDOWN_DAYS = 30;

function stillBlocks(task: AgentTask, now: number): boolean {
  if (task.status === "pending" || task.status === "approved" || task.status === "claimed") {
    return true;
  }
  if (task.status === "rejected" && task.reviewedAt) {
    return now - Date.parse(task.reviewedAt) < REJECTION_COOLDOWN_DAYS * 86_400_000;
  }
  return false;
}

export interface SeoAuditOptions {
  thresholds?: Partial<SeoThresholds>;
  /** Override "today" (tests). */
  now?: Date;
}

export interface SeoAuditResult {
  report: SeoAuditReport;
  tasks: AgentTask[];
  rows: KeywordMetrics[];
}

/**
 * One SEO cycle: pull Search Console rows and product SEO fields, save a
 * ranking snapshot, compare with the previous one, and draft agent tasks as
 * "pending". Nothing is sent to an agent or written to the store here; a
 * human approves tasks first.
 */
export async function runSeoAudit(
  lookbackDays: number,
  options: SeoAuditOptions = {}
): Promise<SeoAuditResult> {
  const now = options.now ?? new Date();
  const [rankings, products, targets] = await Promise.all([
    fetchKeywordMetrics(lookbackDays, { now }),
    fetchProductSeoFacts(),
    getTargetKeywords(),
  ]);

  const previous = await previousSnapshot(rankings.endDate);
  await saveSnapshot({
    id: randomUUID(),
    createdAt: now.toISOString(),
    startDate: rankings.startDate,
    endDate: rankings.endDate,
    rows: rankings.rows,
  });

  const drafts = evaluateSeoRules({
    rows: rankings.rows,
    previousRows: previous?.rows,
    targets,
    products,
    windowDays: lookbackDays,
    thresholds: { ...DEFAULT_SEO_THRESHOLDS, ...options.thresholds },
  });

  const existing = await listTasks();
  const blocked = new Set(
    existing.filter((t) => stillBlocks(t, now.getTime())).map((t) => t.dedupeKey)
  );

  const auditId = randomUUID();
  const tasks: AgentTask[] = [];
  let skippedDuplicates = 0;
  for (const draft of drafts) {
    if (blocked.has(draft.dedupeKey)) {
      skippedDuplicates++;
      continue;
    }
    blocked.add(draft.dedupeKey);
    tasks.push({
      ...draft,
      id: randomUUID(),
      seoAuditId: auditId,
      createdAt: now.toISOString(),
      status: "pending",
    });
  }

  const priorityRank = { high: 0, medium: 1, low: 2 };
  tasks.sort(
    (a, b) =>
      priorityRank[a.priority] - priorityRank[b.priority] ||
      b.estimatedMonthlyClicks - a.estimatedMonthlyClicks
  );

  const report: SeoAuditReport = {
    id: auditId,
    createdAt: now.toISOString(),
    startDate: rankings.startDate,
    endDate: rankings.endDate,
    keywordRows: rankings.rows.length,
    comparedToSnapshotId: previous?.id,
    taskIds: tasks.map((t) => t.id),
    skippedDuplicates,
  };

  await addTasks(tasks);
  await saveSeoAudit(report);
  return { report, tasks, rows: rankings.rows };
}
