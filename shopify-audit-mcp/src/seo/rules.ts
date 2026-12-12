import type { AgentTask, KeywordMetrics, ProductSeoFacts, TargetKeyword } from "../types.js";

/** A task as a rule drafts it, before the engine gives it an id and status. */
export type TaskDraft = Omit<AgentTask, "id" | "seoAuditId" | "createdAt" | "status">;

export interface SeoThresholds {
  /** Ignore queries with fewer impressions than this over the window. */
  minImpressions: number;
  strikingDistanceMax: number;
  lowCtrMaxPosition: number;
  /** Flag CTR below this fraction of the expected CTR for the position. */
  lowCtrRatio: number;
  dropPositions: number;
  dropMinImpressions: number;
  /** A second page needs this share of a query's impressions to count as competing. */
  cannibalMinShare: number;
  authorityMinPosition: number;
  feedMinImpressions: number;
  minDescriptionLength: number;
  seoTitleMaxLength: number;
  metaDescriptionMin: number;
  metaDescriptionMax: number;
}

export const DEFAULT_SEO_THRESHOLDS: SeoThresholds = {
  minImpressions: 200,
  strikingDistanceMax: 20,
  lowCtrMaxPosition: 10,
  lowCtrRatio: 0.5,
  dropPositions: 3,
  dropMinImpressions: 100,
  cannibalMinShare: 0.2,
  authorityMinPosition: 20,
  feedMinImpressions: 100,
  minDescriptionLength: 300,
  seoTitleMaxLength: 70,
  metaDescriptionMin: 70,
  metaDescriptionMax: 160,
};

export interface SeoContext {
  rows: KeywordMetrics[];
  previousRows?: KeywordMetrics[];
  targets: TargetKeyword[];
  products: ProductSeoFacts[];
  /** Days in the Search Console window, to scale estimates to 30 days. */
  windowDays: number;
  thresholds: SeoThresholds;
}

// Rough organic CTR by position (blended from public CTR studies). Only used to
// rank tasks against each other, so being approximately right is enough.
const CTR_BY_POSITION = [0.28, 0.15, 0.1, 0.07, 0.05, 0.04, 0.03, 0.025, 0.02, 0.018];

export function expectedCtr(position: number): number {
  const p = Math.max(1, Math.round(position));
  if (p <= 10) return CTR_BY_POSITION[p - 1];
  if (p <= 20) return 0.01;
  return 0.003;
}

const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
const pos = (n: number) => n.toFixed(1);

function priorityFor(monthlyClicks: number, isTarget = false): TaskDraft["priority"] {
  if (monthlyClicks >= 50) return "high";
  if (monthlyClicks >= 15 || isTarget) return "medium";
  return "low";
}

function monthly(ctx: SeoContext, clicksInWindow: number): number {
  return Math.max(0, Math.round((clicksInWindow * 30) / ctx.windowDays));
}

function rowEvidence(r: KeywordMetrics): string {
  return (
    `"${r.query}" on ${r.path}: position ${pos(r.position)}, ${r.impressions} impressions, ` +
    `${r.clicks} clicks (${pct(r.ctr)} CTR)`
  );
}

/** Rows grouped by lower-cased query. */
function byQuery(rows: KeywordMetrics[]): Map<string, KeywordMetrics[]> {
  const map = new Map<string, KeywordMetrics[]>();
  for (const r of rows) {
    const key = r.query.toLowerCase();
    const list = map.get(key) ?? [];
    list.push(r);
    map.set(key, list);
  }
  return map;
}

/** The page getting most of a query's impressions. */
function primary(rows: KeywordMetrics[]): KeywordMetrics {
  return rows.reduce((a, b) => (b.impressions > a.impressions ? b : a));
}

function totalImpressions(rows: KeywordMetrics[]): number {
  return rows.reduce((n, r) => n + r.impressions, 0);
}

function isTarget(ctx: SeoContext, query: string): boolean {
  const q = query.toLowerCase();
  return ctx.targets.some((t) => t.keyword.toLowerCase() === q);
}

// --- Rules -----------------------------------------------------------------

/** Queries where more than one page competes, so neither ranks as well as one could. */
export function cannibalisation(ctx: SeoContext): TaskDraft[] {
  const t = ctx.thresholds;
  const tasks: TaskDraft[] = [];
  for (const rows of byQuery(ctx.rows).values()) {
    const total = totalImpressions(rows);
    if (total < t.minImpressions) continue;
    const competing = rows.filter((r) => r.impressions / total >= t.cannibalMinShare);
    if (competing.length < 2) continue;

    const best = competing.reduce((a, b) => (b.position < a.position ? b : a));
    const clicks = rows.reduce((n, r) => n + r.clicks, 0);
    const gain = total * expectedCtr(Math.max(1, best.position - 3)) - clicks;
    const est = monthly(ctx, gain);
    const others = competing.filter((r) => r !== best).map((r) => r.path);

    tasks.push({
      dedupeKey: `cannibalisation:${best.query.toLowerCase()}`,
      type: "on-page",
      rule: "cannibalisation",
      title: `${competing.length} pages compete for "${best.query}"`,
      brief:
        `Make ${best.path} the one page for "${best.query}". On ${others.join(", ")}, ` +
        `remove or reword copy aimed at this exact phrase and add an internal link to ${best.path} ` +
        `using "${best.query}" as anchor text. If a competing page is a near-duplicate, propose a ` +
        "redirect or canonical instead (a human applies those).",
      targetPath: best.path,
      keywords: [best.query],
      evidence: competing.map(rowEvidence),
      estimatedMonthlyClicks: est,
      priority: priorityFor(est, isTarget(ctx, best.query)),
    });
  }
  return tasks;
}

/** Positions 8-20: page one is close, and on-page work is usually enough. */
export function strikingDistance(ctx: SeoContext, skipQueries: Set<string>): TaskDraft[] {
  const t = ctx.thresholds;
  const tasks: TaskDraft[] = [];
  for (const [q, rows] of byQuery(ctx.rows)) {
    if (skipQueries.has(q)) continue;
    const r = primary(rows);
    if (r.path === "/") continue; // handled as a content gap
    if (r.impressions < t.minImpressions) continue;
    if (r.position <= 7.5 || r.position > t.strikingDistanceMax) continue;

    const est = monthly(ctx, r.impressions * Math.max(0, expectedCtr(3) - r.ctr));
    tasks.push({
      dedupeKey: `striking-distance:${r.path}:${q}`,
      type: "on-page",
      rule: "striking-distance",
      title: `Push "${r.query}" from position ${pos(r.position)} onto page one`,
      brief:
        `${r.path} ranks around position ${pos(r.position)} for "${r.query}". Work the exact phrase ` +
        "into the H1 or first heading, the first 100 words and one image alt text. Add a short " +
        "section answering what searchers want to know about it, and add 2-3 internal links " +
        `to ${r.path} from related pages with "${r.query}" or a close variant as anchor text.`,
      targetPath: r.path,
      keywords: [r.query],
      evidence: [rowEvidence(r)],
      estimatedMonthlyClicks: est,
      priority: priorityFor(est, isTarget(ctx, r.query)),
    });
  }
  return tasks;
}

/** Ranks well but the snippet doesn't earn the click. */
export function lowCtr(ctx: SeoContext): TaskDraft[] {
  const t = ctx.thresholds;
  const tasks: TaskDraft[] = [];
  for (const [q, rows] of byQuery(ctx.rows)) {
    const r = primary(rows);
    if (r.impressions < t.minImpressions || r.position > t.lowCtrMaxPosition) continue;
    const expected = expectedCtr(r.position);
    if (r.ctr >= expected * t.lowCtrRatio) continue;

    const est = monthly(ctx, r.impressions * (expected - r.ctr));
    tasks.push({
      dedupeKey: `low-ctr:${r.path}:${q}`,
      type: "on-page",
      rule: "low-ctr",
      title: `Low click-through for "${r.query}" at position ${pos(r.position)}`,
      brief:
        `Rewrite the SEO title and meta description of ${r.path}. Lead the title with ` +
        `"${r.query}" (under 60 characters) and give the description a concrete reason to click, ` +
        "such as price, shipping time, customisation or reviews (120-155 characters). Draft 2 " +
        "options for review.",
      targetPath: r.path,
      keywords: [r.query],
      evidence: [rowEvidence(r), `Expected CTR at this position is about ${pct(expected)}`],
      estimatedMonthlyClicks: est,
      priority: priorityFor(est, isTarget(ctx, r.query)),
    });
  }
  return tasks;
}

/** Positions that fell since the previous snapshot. */
export function rankingDrop(ctx: SeoContext): TaskDraft[] {
  if (!ctx.previousRows?.length) return [];
  const t = ctx.thresholds;
  const prev = new Map(ctx.previousRows.map((r) => [`${r.query.toLowerCase()}|${r.path}`, r]));
  const tasks: TaskDraft[] = [];
  for (const r of ctx.rows) {
    const before = prev.get(`${r.query.toLowerCase()}|${r.path}`);
    if (!before) continue;
    if (r.impressions < t.dropMinImpressions) continue;
    if (r.position - before.position < t.dropPositions) continue;

    const est = monthly(ctx, r.impressions * Math.max(0, expectedCtr(before.position) - r.ctr));
    tasks.push({
      dedupeKey: `ranking-drop:${r.path}:${r.query.toLowerCase()}`,
      type: "technical",
      rule: "ranking-drop",
      title: `"${r.query}" dropped from ${pos(before.position)} to ${pos(r.position)}`,
      brief:
        `Find out why ${r.path} slipped for "${r.query}". Check it's still indexed and its ` +
        "canonical points to itself, look for recent edits to the page or theme, and compare it " +
        "against the pages now ranking above it. Report the likely cause, then propose a content " +
        "refresh that closes the gap with those pages.",
      targetPath: r.path,
      keywords: [r.query],
      evidence: [`Was position ${pos(before.position)} last snapshot`, rowEvidence(r)],
      estimatedMonthlyClicks: est,
      priority: priorityFor(est, isTarget(ctx, r.query)),
    });
  }
  return tasks;
}

/** Demand with no page built for it: only the home page shows up, or nothing ranks. */
export function contentGap(ctx: SeoContext): TaskDraft[] {
  const t = ctx.thresholds;
  const tasks: TaskDraft[] = [];
  const grouped = byQuery(ctx.rows);

  for (const [q, rows] of grouped) {
    const r = primary(rows);
    if (r.path !== "/" || r.impressions < t.minImpressions || r.position <= 3) continue;
    const est = monthly(ctx, r.impressions * expectedCtr(5));
    tasks.push({
      dedupeKey: `content-gap:${q}`,
      type: "content",
      rule: "content-gap",
      title: `Create a page for "${r.query}"`,
      brief:
        `Searchers looking for "${r.query}" only find the home page (position ${pos(r.position)}). ` +
        "Write a brief for a dedicated page: a buying guide or blog post if the query asks a " +
        "question or wants ideas, a collection page if it names a product type. Include the target " +
        "phrase, 3-5 related subtopics, the products to link to, and a suggested URL handle.",
      targetPath: "/",
      keywords: [r.query],
      evidence: [rowEvidence(r)],
      estimatedMonthlyClicks: est,
      priority: priorityFor(est, isTarget(ctx, r.query)),
    });
  }

  for (const target of ctx.targets) {
    const q = target.keyword.toLowerCase();
    const ranking = grouped.get(q) ?? [];
    const onTargetPage = target.path ? ranking.filter((r) => r.path === target.path) : ranking;
    if (onTargetPage.length > 0) continue;

    if (target.path) {
      tasks.push({
        dedupeKey: `target-not-ranking:${target.path}:${q}`,
        type: "on-page",
        rule: "target-not-ranking",
        title: `${target.path} doesn't rank for target "${target.keyword}"`,
        brief:
          `"${target.keyword}" is a target keyword for ${target.path}, but Search Console shows ` +
          "no impressions for it on that page" +
          (ranking.length ? ` (it shows up on ${ranking.map((r) => r.path).join(", ")} instead)` : "") +
          ". Add the phrase to the SEO title, H1 and opening copy, and link to the page with it " +
          "from the home page or a collection.",
        targetPath: target.path,
        keywords: [target.keyword],
        evidence: ranking.length ? ranking.map(rowEvidence) : ["No Search Console rows for this query"],
        estimatedMonthlyClicks: 0,
        priority: "medium",
      });
    } else {
      tasks.push({
        dedupeKey: `content-gap:${q}`,
        type: "content",
        rule: "content-gap",
        title: `Create a page for target "${target.keyword}"`,
        brief:
          `"${target.keyword}" is a target keyword and no page ranks for it yet. Write a brief ` +
          "for a dedicated page (collection, product, or guide, whichever fits the intent) with " +
          "the target phrase, related subtopics, products to feature, and a suggested URL handle.",
        targetPath: "/",
        keywords: [target.keyword],
        evidence: ["No Search Console rows for this query"],
        estimatedMonthlyClicks: 0,
        priority: "medium",
      });
    }
  }
  return tasks;
}

/** Product pages that get search impressions but have thin SEO fields. */
export function weakProductFeed(ctx: SeoContext): TaskDraft[] {
  const t = ctx.thresholds;
  const tasks: TaskDraft[] = [];
  for (const p of ctx.products) {
    const rows = ctx.rows.filter((r) => r.path === p.path);
    const impressions = totalImpressions(rows);
    if (impressions < t.feedMinImpressions) continue;

    const issues = productIssues(p, t);
    if (issues.length === 0) continue;

    const topQueries = [...rows].sort((a, b) => b.impressions - a.impressions).slice(0, 5);
    const est = monthly(ctx, impressions * 0.01);
    tasks.push({
      dedupeKey: `product-feed:${p.path}`,
      type: "product-feed",
      rule: "weak-product-feed",
      title: `Fill in product SEO fields for ${p.title}`,
      brief:
        `Improve the Shopify product fields for "${p.title}" (${p.productId}): ` +
        issues.join("; ") +
        ". Use these search queries the product already shows up for: " +
        topQueries.map((r) => `"${r.query}"`).join(", ") +
        ". Return the new values for review; don't write to Shopify.",
      targetPath: p.path,
      keywords: topQueries.map((r) => r.query),
      evidence: [`${impressions} impressions across ${rows.length} queries`, ...issues],
      estimatedMonthlyClicks: est,
      priority: priorityFor(est),
    });
  }
  return tasks;
}

export function productIssues(p: ProductSeoFacts, t: SeoThresholds): string[] {
  const issues: string[] = [];
  if (!p.seoTitle?.trim()) issues.push("SEO title is empty");
  else if (p.seoTitle.length > t.seoTitleMaxLength) {
    issues.push(`SEO title is ${p.seoTitle.length} characters (keep under ${t.seoTitleMaxLength})`);
  }
  const meta = p.seoDescription?.trim() ?? "";
  if (!meta) issues.push("meta description is empty");
  else if (meta.length < t.metaDescriptionMin || meta.length > t.metaDescriptionMax) {
    issues.push(
      `meta description is ${meta.length} characters (aim for ${t.metaDescriptionMin}-${t.metaDescriptionMax})`
    );
  }
  if (p.descriptionLength < t.minDescriptionLength) {
    issues.push(
      `description is only ${p.descriptionLength} characters (write at least ${t.minDescriptionLength})`
    );
  }
  if (p.imagesMissingAlt > 0) {
    issues.push(`${p.imagesMissingAlt} of ${p.imageCount} images have no alt text`);
  }
  return issues;
}

/** Stuck past page two even though the page itself looks fine: needs links. */
export function authorityGap(ctx: SeoContext, weakFeedPaths: Set<string>): TaskDraft[] {
  const t = ctx.thresholds;
  const tasks: TaskDraft[] = [];
  for (const [q, rows] of byQuery(ctx.rows)) {
    const target = ctx.targets.find((x) => x.keyword.toLowerCase() === q);
    const candidates = target?.path ? rows.filter((r) => r.path === target.path) : rows;
    if (candidates.length === 0) continue;
    const r = primary(candidates);
    if (r.path === "/" || weakFeedPaths.has(r.path)) continue;
    if (r.position <= t.authorityMinPosition) continue;
    if (!target && r.impressions < t.minImpressions) continue;

    const est = monthly(ctx, r.impressions * expectedCtr(10));
    tasks.push({
      dedupeKey: `backlinks:${r.path}:${q}`,
      type: "backlinks",
      rule: "authority-gap",
      title: `Build links to ${r.path} for "${r.query}"`,
      brief:
        `${r.path} is stuck around position ${pos(r.position)} for "${r.query}" though its on-page ` +
        "fields look complete, which usually means it needs more authority. Find 10-20 relevant " +
        "link prospects (car show directories, car club sites, event organisers, automotive " +
        "bloggers, local event listings), note why each fits, and draft a short outreach email. " +
        "Don't send anything; return the list and drafts for review.",
      targetPath: r.path,
      keywords: [r.query],
      evidence: [rowEvidence(r)],
      estimatedMonthlyClicks: est,
      priority: priorityFor(est, Boolean(target)),
    });
  }
  return tasks;
}

/** Runs every rule, resolving overlaps so one problem produces one task. */
export function evaluateSeoRules(ctx: SeoContext): TaskDraft[] {
  const cannibal = cannibalisation(ctx);
  const cannibalQueries = new Set(cannibal.flatMap((t) => t.keywords.map((k) => k.toLowerCase())));
  const feed = weakProductFeed(ctx);
  const weakFeedPaths = new Set(feed.map((t) => t.targetPath));

  return [
    ...cannibal,
    ...strikingDistance(ctx, cannibalQueries),
    ...lowCtr(ctx),
    ...rankingDrop(ctx),
    ...contentGap(ctx),
    ...feed,
    ...authorityGap(ctx, weakFeedPaths),
  ];
}
