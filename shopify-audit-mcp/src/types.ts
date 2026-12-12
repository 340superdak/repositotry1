// Shared domain types used across the audit engine, proposal store, and MCP tools.

export interface ShopifyPage {
  id: string;
  handle: string;
  path: string;
  title: string;
  type: "home" | "product" | "collection" | "cart" | "checkout" | "page" | "blog";
  templateSuffix?: string;
}

export interface DeviceBreakdown {
  desktop: number;
  mobile: number;
  tablet: number;
}

/** Raw GA4 metrics for a single page/path over a lookback window. */
export interface GA4PageMetrics {
  path: string;
  sessions: number;
  screenPageViews: number;
  averageEngagementTimeSeconds: number;
  bounceRate: number; // 0..1
  conversions: number; // purchase events attributed to sessions that viewed this page
  deviceSessions: DeviceBreakdown;
}

/** Shopify-side facts about a page (independent of analytics). */
export interface ShopifyPageFacts {
  path: string;
  page: ShopifyPage;
  hasProductReviews?: boolean;
  productPriceCents?: number;
  productImageCount?: number;
  cartAbandonmentRate?: number; // 0..1, only meaningful for cart/checkout
}

/** Merged, analysis-ready record for one page. */
export interface PageMetrics {
  path: string;
  page: ShopifyPage;
  ga4: GA4PageMetrics;
  shopify: ShopifyPageFacts;
  conversionRate: number; // conversions / sessions, 0..1
}

export type RecommendationSeverity = "low" | "medium" | "high";

export type ProposalRiskLevel = "low" | "medium" | "high";

/** A concrete, machine-applicable change (currently: a theme asset/file upsert). */
export interface ThemeFileChange {
  /** Path within the theme, e.g. "sections/hero.liquid" or "templates/product.json". */
  filePath: string;
  /** Full new file content, or a JSON-merge patch for *.json section/template files. */
  newContent: string;
  previousContent?: string;
  description: string;
}

export interface ChangeProposal {
  id: string;
  auditId: string;
  createdAt: string;
  recommendationId: string;
  title: string;
  rationale: string;
  evidence: string[];
  riskLevel: ProposalRiskLevel;
  /** Theme file edits this proposal would make. Empty for copy/strategy-only recommendations. */
  themeChanges: ThemeFileChange[];
  status: "pending" | "approved" | "rejected" | "applied";
  reviewedAt?: string;
  reviewedBy?: string;
  reviewNote?: string;
  appliedAt?: string;
  /** Populated once applied: the (non-live, draft) theme id/preview URL the change was written to. */
  appliedTo?: {
    themeId: string;
    previewUrl: string;
  };
}

export interface Recommendation {
  id: string;
  path: string;
  title: string;
  category:
    | "conversion"
    | "engagement"
    | "mobile-ux"
    | "checkout"
    | "content"
    | "performance";
  severity: RecommendationSeverity;
  rationale: string;
  evidence: string[];
  suggestedThemeChanges: ThemeFileChange[];
}

export interface AuditReport {
  id: string;
  createdAt: string;
  lookbackDays: number;
  pagesAnalyzed: number;
  recommendations: Recommendation[];
}

/** One Google Search Console row: how a page performed for one search query. */
export interface KeywordMetrics {
  query: string;
  /** Path portion of the ranking URL, e.g. "/products/foo", so it joins with Shopify/GA4 data. */
  path: string;
  /** Full URL as reported by Search Console. */
  url: string;
  clicks: number;
  impressions: number;
  ctr: number; // 0..1
  position: number; // average position, 1 = top result
}

export interface KeywordRankingsResult {
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  rows: KeywordMetrics[];
}

// ---------------------------------------------------------------------------
// SEO: ranking history, target keywords, and tasks for downstream agents.
// ---------------------------------------------------------------------------

/** One saved copy of Search Console rows, so later audits can measure movement. */
export interface RankingSnapshot {
  id: string;
  createdAt: string;
  startDate: string;
  endDate: string;
  rows: KeywordMetrics[];
}

/** A keyword the store wants to rank for, optionally pinned to the page that should rank. */
export interface TargetKeyword {
  keyword: string;
  path?: string;
}

/** Shopify product fields that matter for search and shopping feeds. */
export interface ProductSeoFacts {
  path: string;
  productId: string;
  title: string;
  seoTitle?: string;
  seoDescription?: string;
  descriptionLength: number; // plain-text characters
  imageCount: number;
  imagesMissingAlt: number;
}

export type AgentTaskType = "product-feed" | "content" | "backlinks" | "on-page" | "technical";

export type AgentTaskStatus =
  | "pending" // drafted by an audit, waiting for a human
  | "approved" // a human said yes; an agent may claim it
  | "rejected"
  | "claimed" // an agent is working on it
  | "done"
  | "failed";

export interface AgentTask {
  id: string;
  seoAuditId: string;
  createdAt: string;
  /** Same work found again by a later audit gets the same key, so it isn't re-drafted. */
  dedupeKey: string;
  type: AgentTaskType;
  rule: string;
  title: string;
  /** Instructions for the agent that picks this up. */
  brief: string;
  targetPath: string;
  keywords: string[];
  evidence: string[];
  /** Rough extra clicks per 30 days if the task works. A ranking signal, not a promise. */
  estimatedMonthlyClicks: number;
  priority: "low" | "medium" | "high";
  status: AgentTaskStatus;
  reviewedAt?: string;
  reviewedBy?: string;
  reviewNote?: string;
  claimedBy?: string;
  claimedAt?: string;
  completedAt?: string;
  resultSummary?: string;
  resultUrl?: string;
}

export interface SeoAuditReport {
  id: string;
  createdAt: string;
  startDate: string;
  endDate: string;
  keywordRows: number;
  comparedToSnapshotId?: string;
  /** Task ids drafted by this audit (already-open duplicates are skipped). */
  taskIds: string[];
  skippedDuplicates: number;
}
