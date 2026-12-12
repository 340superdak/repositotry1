import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { config, hasLiveGSCCredentials } from "../config.js";
import { MOCK_TARGET_KEYWORDS } from "../mocks/fixtures.js";
import type { AgentTask, RankingSnapshot, SeoAuditReport, TargetKeyword } from "../types.js";

// Same single-process JSON-file approach as src/proposals/store.ts. Swap for a
// database before running several writers (for example, many agents) at once.

const SNAPSHOTS_FILE = () => path.join(config.dataDir, "ranking-snapshots.json");
const SEO_AUDITS_FILE = () => path.join(config.dataDir, "seo-audits.json");
const TASKS_FILE = () => path.join(config.dataDir, "agent-tasks.json");
const TARGETS_FILE = () => path.join(config.dataDir, "target-keywords.json");

/** Snapshots kept on disk. Weekly audits -> about a year of history. */
const MAX_SNAPSHOTS = 60;
/** Rows kept per snapshot, highest impressions first, to keep the file a sane size. */
const MAX_ROWS_PER_SNAPSHOT = 5000;

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    throw err;
  }
}

async function writeJson(file: string, data: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(data, null, 2), "utf8");
}

// --- Snapshots -------------------------------------------------------------

export async function listSnapshots(): Promise<RankingSnapshot[]> {
  return readJson<RankingSnapshot[]>(SNAPSHOTS_FILE(), []);
}

export async function saveSnapshot(snapshot: RankingSnapshot): Promise<RankingSnapshot> {
  const trimmed: RankingSnapshot = {
    ...snapshot,
    rows: [...snapshot.rows]
      .sort((a, b) => b.impressions - a.impressions)
      .slice(0, MAX_ROWS_PER_SNAPSHOT),
  };
  const all = await listSnapshots();
  all.push(trimmed);
  await writeJson(SNAPSHOTS_FILE(), all.slice(-MAX_SNAPSHOTS));
  return trimmed;
}

/**
 * Latest snapshot covering an earlier window than `endDate`. Re-running an
 * audit on the same day compares against the last *different* window, not
 * against itself.
 */
export async function previousSnapshot(endDate: string): Promise<RankingSnapshot | undefined> {
  const all = await listSnapshots();
  return all.filter((s) => s.endDate < endDate).at(-1);
}

// --- SEO audits ------------------------------------------------------------

export async function saveSeoAudit(report: SeoAuditReport): Promise<void> {
  const all = await readJson<SeoAuditReport[]>(SEO_AUDITS_FILE(), []);
  all.push(report);
  await writeJson(SEO_AUDITS_FILE(), all);
}

export async function listSeoAudits(): Promise<SeoAuditReport[]> {
  return readJson<SeoAuditReport[]>(SEO_AUDITS_FILE(), []);
}

// --- Agent tasks -----------------------------------------------------------

export async function listTasks(): Promise<AgentTask[]> {
  return readJson<AgentTask[]>(TASKS_FILE(), []);
}

export async function getTask(taskId: string): Promise<AgentTask | undefined> {
  return (await listTasks()).find((t) => t.id === taskId);
}

export async function addTasks(tasks: AgentTask[]): Promise<void> {
  const all = await listTasks();
  all.push(...tasks);
  await writeJson(TASKS_FILE(), all);
}

export async function updateTask(taskId: string, patch: Partial<AgentTask>): Promise<AgentTask> {
  const all = await listTasks();
  const i = all.findIndex((t) => t.id === taskId);
  if (i === -1) throw new Error(`Task not found: ${taskId}`);
  all[i] = { ...all[i], ...patch };
  await writeJson(TASKS_FILE(), all);
  return all[i];
}

// --- Target keywords -------------------------------------------------------

/**
 * Reads data/target-keywords.json. With no file: mock targets in mock mode, or
 * an empty list against a real Search Console property.
 */
export async function getTargetKeywords(): Promise<TargetKeyword[]> {
  const fallback = hasLiveGSCCredentials() ? [] : MOCK_TARGET_KEYWORDS;
  return readJson<TargetKeyword[]>(TARGETS_FILE(), fallback);
}

export async function setTargetKeywords(targets: TargetKeyword[]): Promise<void> {
  const seen = new Set<string>();
  const clean = targets
    .map((t) => ({ keyword: t.keyword.trim(), ...(t.path ? { path: t.path.trim() } : {}) }))
    .filter((t) => {
      const k = t.keyword.toLowerCase();
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  await writeJson(TARGETS_FILE(), clean);
}
