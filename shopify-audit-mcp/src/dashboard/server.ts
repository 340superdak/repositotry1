import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { config, hasLiveGSCCredentials, hasLiveShopifyCredentials } from "../config.js";
import { runSeoAudit } from "../seo/engine.js";
import { buildSeoReport } from "../seo/report.js";
import {
  getTargetKeywords,
  getTask,
  listSeoAudits,
  listTasks,
  setTargetKeywords,
} from "../seo/store.js";
import { approveTask, rejectTask, TaskStateError } from "../seo/tasks.js";
import type { AgentTaskStatus, AgentTaskType, TargetKeyword } from "../types.js";
import { DASHBOARD_HTML } from "./page.js";

export interface DashboardOptions {
  /** When set, every /api request must send it in the x-dashboard-token header. */
  token?: string;
  /** Shown in the page header. */
  storeName?: string;
}

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const TASK_STATUSES: AgentTaskStatus[] = ["pending", "approved", "rejected", "claimed", "done", "failed"];
const TASK_TYPES: AgentTaskType[] = ["product-feed", "content", "backlinks", "on-page", "technical"];
const MAX_BODY_BYTES = 100_000;

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  // Requiring a JSON content type means a cross-site page can't post here
  // without a CORS preflight, which this server never answers.
  if (!(req.headers["content-type"] ?? "").startsWith("application/json")) {
    throw new HttpError(415, "Send Content-Type: application/json");
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, "Request body too large");
    chunks.push(chunk as Buffer);
  }
  if (size === 0) return {};
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error();
    return parsed as Record<string, unknown>;
  } catch {
    throw new HttpError(400, "Body must be a JSON object");
  }
}

function optionalString(v: unknown, max = 500): string | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string") throw new HttpError(400, "Expected a string");
  return v.slice(0, max);
}

function tokenMatches(expected: string, given: string | undefined): boolean {
  if (!given) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

function storeLabel(options: DashboardOptions): string {
  if (options.storeName) return options.storeName;
  const site = config.gsc.siteUrl;
  if (site) return site.replace(/^sc-domain:/, "").replace(/^https?:\/\//, "").replace(/\/$/, "");
  return "Demo store (mock data)";
}

async function handleApi(req: IncomingMessage, res: ServerResponse, url: URL, options: DashboardOptions) {
  const method = req.method ?? "GET";
  const path = url.pathname;

  if (method === "GET" && path === "/api/summary") {
    const [report, audits] = await Promise.all([buildSeoReport(20), listSeoAudits()]);
    return send(res, 200, {
      store: storeLabel(options),
      dataSource: {
        searchConsole: hasLiveGSCCredentials() ? "live" : "mock",
        shopify: hasLiveShopifyCredentials() ? "live" : "mock",
      },
      lastAudit: audits.at(-1) ?? null,
      report,
    });
  }

  if (method === "GET" && path === "/api/tasks") {
    const status = url.searchParams.get("status");
    const type = url.searchParams.get("type");
    if (status && !TASK_STATUSES.includes(status as AgentTaskStatus)) {
      throw new HttpError(400, `Unknown status: ${status}`);
    }
    if (type && !TASK_TYPES.includes(type as AgentTaskType)) {
      throw new HttpError(400, `Unknown type: ${type}`);
    }
    const rank = { high: 0, medium: 1, low: 2 };
    const tasks = (await listTasks())
      .filter((t) => (!status || t.status === status) && (!type || t.type === type))
      .sort(
        (a, b) =>
          rank[a.priority] - rank[b.priority] ||
          b.estimatedMonthlyClicks - a.estimatedMonthlyClicks
      );
    return send(res, 200, tasks);
  }

  const taskAction = path.match(/^\/api\/tasks\/([\w-]+)\/(approve|reject)$/);
  if (method === "POST" && taskAction) {
    const [, id, action] = taskAction;
    const body = await readBody(req);
    const reviewedBy = optionalString(body.reviewedBy, 100);
    const note = optionalString(body.note);
    if (!(await getTask(id))) throw new HttpError(404, `Task not found: ${id}`);
    const task =
      action === "approve" ? await approveTask(id, reviewedBy, note) : await rejectTask(id, reviewedBy, note);
    return send(res, 200, task);
  }

  if (method === "POST" && path === "/api/audit") {
    const body = await readBody(req);
    const days = body.lookbackDays === undefined ? config.defaultLookbackDays : Number(body.lookbackDays);
    if (!Number.isInteger(days) || days < 1 || days > 480) {
      throw new HttpError(400, "lookbackDays must be a whole number from 1 to 480");
    }
    const { report, tasks } = await runSeoAudit(days);
    return send(res, 200, { report, newTasks: tasks.length });
  }

  if (method === "GET" && path === "/api/targets") {
    return send(res, 200, await getTargetKeywords());
  }

  if (method === "PUT" && path === "/api/targets") {
    const body = await readBody(req);
    if (!Array.isArray(body.targets) || body.targets.length > 500) {
      throw new HttpError(400, "targets must be an array of up to 500 items");
    }
    const targets: TargetKeyword[] = body.targets.map((t: unknown) => {
      const item = t as { keyword?: unknown; path?: unknown };
      const keyword = optionalString(item?.keyword, 200);
      if (!keyword) throw new HttpError(400, "Every target needs a keyword");
      const p = optionalString(item?.path, 300);
      if (p && !p.startsWith("/")) throw new HttpError(400, `Path must start with "/": ${p}`);
      return p ? { keyword, path: p } : { keyword };
    });
    await setTargetKeywords(targets);
    return send(res, 200, await getTargetKeywords());
  }

  throw new HttpError(404, "Not found");
}

/** Builds the dashboard HTTP server without starting it (tests call listen themselves). */
export function createDashboardServer(options: DashboardOptions = {}): Server {
  return createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    try {
      if (req.method === "GET" && url.pathname === "/") {
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "Content-Security-Policy":
            "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
          "X-Content-Type-Options": "nosniff",
          "Referrer-Policy": "no-referrer",
        });
        res.end(DASHBOARD_HTML);
        return;
      }
      if (url.pathname.startsWith("/api/")) {
        if (options.token) {
          const given = req.headers["x-dashboard-token"];
          if (!tokenMatches(options.token, Array.isArray(given) ? given[0] : given)) {
            throw new HttpError(401, "Missing or wrong dashboard token");
          }
        }
        await handleApi(req, res, url, options);
        return;
      }
      throw new HttpError(404, "Not found");
    } catch (err) {
      if (err instanceof HttpError) return send(res, err.status, { error: err.message });
      if (err instanceof TaskStateError) return send(res, 409, { error: err.message });
      console.error("Dashboard request failed:", err);
      return send(res, 500, { error: (err as Error).message });
    }
  });
}
