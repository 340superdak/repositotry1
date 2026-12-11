import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { config } from "../src/config.js";
import { fetchKeywordMetrics, gscDateRange, urlToPath } from "../src/clients/gsc.js";
import { clearGoogleTokenCache, getGoogleAccessToken } from "../src/clients/googleAuth.js";
import { MOCK_KEYWORD_METRICS } from "../src/mocks/fixtures.js";

function writeFakeServiceAccount(): string {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const dir = mkdtempSync(path.join(tmpdir(), "gsc-test-"));
  const file = path.join(dir, "sa.json");
  writeFileSync(
    file,
    JSON.stringify({
      client_email: "audit@example.iam.gserviceaccount.com",
      private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    })
  );
  return file;
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

const originalGsc = { ...config.gsc };

afterEach(() => {
  config.gsc = { ...originalGsc };
  clearGoogleTokenCache();
  vi.unstubAllGlobals();
});

describe("gscDateRange", () => {
  it("ends 3 days ago and spans the lookback window inclusively", () => {
    const range = gscDateRange(28, new Date("2026-12-11T15:00:00Z"));
    expect(range).toEqual({ startDate: "2026-11-11", endDate: "2026-12-08" });
  });

  it("handles a 1-day window", () => {
    const range = gscDateRange(1, new Date("2026-03-04T00:00:00Z"));
    expect(range).toEqual({ startDate: "2026-03-01", endDate: "2026-03-01" });
  });
});

describe("urlToPath", () => {
  it("strips origin, query and hash", () => {
    expect(urlToPath("https://carshowboards.com/products/sign?variant=1#x")).toBe("/products/sign");
    expect(urlToPath("https://carshowboards.com/")).toBe("/");
  });
});

describe("fetchKeywordMetrics", () => {
  it("returns mock rows when Search Console isn't configured", async () => {
    config.gsc = { siteUrl: undefined, serviceAccountJsonPath: undefined };
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const result = await fetchKeywordMetrics(28);

    expect(result.rows).toBe(MOCK_KEYWORD_METRICS);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("queries Search Console, pages through results and maps URLs to paths", async () => {
    config.gsc = {
      siteUrl: "sc-domain:carshowboards.com",
      serviceAccountJsonPath: writeFakeServiceAccount(),
    };

    const queryBodies: Array<Record<string, unknown>> = [];
    const queryUrls: string[] = [];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith("https://oauth2.googleapis.com/token")) {
        return jsonResponse({ access_token: "gsc-token", expires_in: 3600 });
      }
      queryUrls.push(url);
      const body = JSON.parse(String(init?.body));
      queryBodies.push(body);
      // First page is "full" (rowLimit rows), second page is short -> stop.
      const count = body.startRow === 0 ? body.rowLimit : 1;
      return jsonResponse({
        rows: Array.from({ length: count }, (_, i) => ({
          keys: [`query ${body.startRow + i}`, "https://carshowboards.com/products/sign?ref=x"],
          clicks: 1,
          impressions: 10,
          ctr: 0.1,
          position: 7.5,
        })),
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await fetchKeywordMetrics(28, {
      maxRows: 30_000,
      now: new Date("2026-12-11T00:00:00Z"),
    });

    expect(queryUrls[0]).toBe(
      "https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Acarshowboards.com/searchAnalytics/query"
    );
    expect(queryBodies).toHaveLength(2);
    expect(queryBodies[0]).toMatchObject({
      startDate: "2026-11-11",
      endDate: "2026-12-08",
      dimensions: ["query", "page"],
      rowLimit: 25_000,
      startRow: 0,
    });
    expect(queryBodies[1]).toMatchObject({ rowLimit: 5_000, startRow: 25_000 });
    expect(result.rows).toHaveLength(25_001);
    expect(result.rows[0]).toEqual({
      query: "query 0",
      url: "https://carshowboards.com/products/sign?ref=x",
      path: "/products/sign",
      clicks: 1,
      impressions: 10,
      ctr: 0.1,
      position: 7.5,
    });
  });

  it("surfaces Search Console errors", async () => {
    config.gsc = {
      siteUrl: "sc-domain:carshowboards.com",
      serviceAccountJsonPath: writeFakeServiceAccount(),
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.startsWith("https://oauth2.googleapis.com/token")
          ? jsonResponse({ access_token: "t", expires_in: 3600 })
          : new Response("User does not have sufficient permission", { status: 403 })
      )
    );

    await expect(fetchKeywordMetrics(28)).rejects.toThrow(/Search Console query failed: 403/);
  });
});

describe("getGoogleAccessToken cache", () => {
  it("keeps a separate token per scope", async () => {
    const keyFile = writeFakeServiceAccount();
    let n = 0;
    const fetchMock = vi.fn(async () =>
      jsonResponse({ access_token: `token-${++n}`, expires_in: 3600 })
    );
    vi.stubGlobal("fetch", fetchMock);

    const ga4 = await getGoogleAccessToken(keyFile, "https://www.googleapis.com/auth/analytics.readonly");
    const gsc = await getGoogleAccessToken(keyFile, "https://www.googleapis.com/auth/webmasters.readonly");
    const ga4Again = await getGoogleAccessToken(keyFile, "https://www.googleapis.com/auth/analytics.readonly");

    expect(ga4).toBe("token-1");
    expect(gsc).toBe("token-2");
    expect(ga4Again).toBe("token-1");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
