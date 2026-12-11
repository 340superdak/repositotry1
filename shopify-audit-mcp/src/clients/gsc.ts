import { config, hasLiveGSCCredentials } from "../config.js";
import { MOCK_KEYWORD_METRICS } from "../mocks/fixtures.js";
import type { KeywordMetrics, KeywordRankingsResult } from "../types.js";
import { getGoogleAccessToken } from "./googleAuth.js";

const GSC_SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";

/** Search Console's max rows per request. */
const PAGE_SIZE = 25_000;

/**
 * Search Console data lags 2-3 days. Ending the window 3 days ago keeps the
 * last days from looking like a sudden traffic drop.
 */
const DATA_LAG_DAYS = 3;

interface SearchAnalyticsResponse {
  rows?: Array<{
    keys: string[];
    clicks: number;
    impressions: number;
    ctr: number;
    position: number;
  }>;
}

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Inclusive [startDate, endDate] covering `lookbackDays` days, ending DATA_LAG_DAYS ago. */
export function gscDateRange(
  lookbackDays: number,
  now: Date = new Date()
): { startDate: string; endDate: string } {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  end.setUTCDate(end.getUTCDate() - DATA_LAG_DAYS);
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - (lookbackDays - 1));
  return { startDate: isoDate(start), endDate: isoDate(end) };
}

/** "https://carshowboards.com/products/x?y=1" -> "/products/x". Non-URLs pass through. */
export function urlToPath(url: string): string {
  try {
    return new URL(url).pathname || "/";
  } catch {
    return url;
  }
}

async function querySearchAnalytics(
  body: Record<string, unknown>
): Promise<SearchAnalyticsResponse> {
  const token = await getGoogleAccessToken(config.gsc.serviceAccountJsonPath!, GSC_SCOPE);
  const site = encodeURIComponent(config.gsc.siteUrl!);
  const res = await fetch(
    `https://www.googleapis.com/webmasters/v3/sites/${site}/searchAnalytics/query`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    }
  );
  if (!res.ok) {
    throw new Error(`Search Console query failed: ${res.status} ${await res.text()}`);
  }
  return (await res.json()) as SearchAnalyticsResponse;
}

export interface FetchKeywordOptions {
  /** Stop paging after this many rows. Defaults to 100k. */
  maxRows?: number;
  /** Override "today" (tests). */
  now?: Date;
}

/**
 * Fetches query + page performance (clicks, impressions, CTR, average
 * position) from Google Search Console. Falls back to deterministic mock
 * fixtures when GSC_SITE_URL or a service account key isn't configured.
 */
export async function fetchKeywordMetrics(
  lookbackDays: number,
  options: FetchKeywordOptions = {}
): Promise<KeywordRankingsResult> {
  const range = gscDateRange(lookbackDays, options.now);

  if (!hasLiveGSCCredentials()) {
    return { ...range, rows: MOCK_KEYWORD_METRICS };
  }

  const maxRows = options.maxRows ?? 100_000;
  const rows: KeywordMetrics[] = [];

  for (let startRow = 0; startRow < maxRows; startRow += PAGE_SIZE) {
    const rowLimit = Math.min(PAGE_SIZE, maxRows - startRow);
    const response = await querySearchAnalytics({
      startDate: range.startDate,
      endDate: range.endDate,
      dimensions: ["query", "page"],
      type: "web",
      rowLimit,
      startRow,
    });
    const batch = response.rows ?? [];
    for (const row of batch) {
      const [query, url] = row.keys;
      rows.push({
        query,
        url,
        path: urlToPath(url),
        clicks: row.clicks,
        impressions: row.impressions,
        ctr: row.ctr,
        position: row.position,
      });
    }
    if (batch.length < rowLimit) break;
  }

  return { ...range, rows };
}
