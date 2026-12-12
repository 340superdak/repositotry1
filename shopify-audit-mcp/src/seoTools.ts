import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { config, hasLiveGSCCredentials, hasLiveShopifyCredentials } from "./config.js";
import { runSeoAudit } from "./seo/engine.js";
import { buildSeoReport } from "./seo/report.js";
import { getTargetKeywords, getTask, listSeoAudits, listTasks, setTargetKeywords } from "./seo/store.js";
import { approveTask, claimTask, completeTask, rejectTask, TaskStateError } from "./seo/tasks.js";

function json(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

function errorResult(message: string) {
  return { content: [{ type: "text" as const, text: message }], isError: true as const };
}

async function guarded<T>(fn: () => Promise<T>) {
  try {
    return json(await fn());
  } catch (err) {
    if (err instanceof TaskStateError) return errorResult(err.message);
    throw err;
  }
}

const taskType = z.enum(["product-feed", "content", "backlinks", "on-page", "technical"]);
const taskStatus = z.enum(["pending", "approved", "rejected", "claimed", "done", "failed"]);

export function registerSeoTools(server: McpServer): void {
  server.registerTool(
    "run_seo_audit",
    {
      title: "Run an SEO audit",
      description:
        "Pulls Google Search Console rankings and Shopify product SEO fields, saves a ranking " +
        "snapshot, compares it with the previous one, and drafts agent tasks (product feed, " +
        "content, backlinks, on-page, technical) as 'pending'. Work already queued isn't drafted " +
        "twice. Nothing reaches an agent until a human approves it with approve_agent_task.",
      inputSchema: {
        lookbackDays: z.number().int().positive().max(480).optional(),
      },
    },
    async ({ lookbackDays }) => {
      const { report, tasks } = await runSeoAudit(lookbackDays ?? config.defaultLookbackDays);
      return json({
        ...report,
        dataSource: {
          searchConsole: hasLiveGSCCredentials() ? "live" : "mock",
          shopify: hasLiveShopifyCredentials() ? "live" : "mock",
        },
        tasks: tasks.map((t) => ({
          id: t.id,
          type: t.type,
          priority: t.priority,
          title: t.title,
          estimatedMonthlyClicks: t.estimatedMonthlyClicks,
        })),
      });
    }
  );

  server.registerTool(
    "seo_report",
    {
      title: "SEO dashboard summary",
      description:
        "Summary of the latest saved rankings: totals vs the previous snapshot, position " +
        "buckets, top keywords, striking-distance keywords (positions 8-20), biggest gains and " +
        "drops, and the agent task queue. Run run_seo_audit first to refresh the data.",
      inputSchema: { limit: z.number().int().positive().max(100).optional() },
    },
    async ({ limit }) => json(await buildSeoReport(limit ?? 10))
  );

  server.registerTool(
    "list_seo_audits",
    {
      title: "List SEO audits",
      description: "Past SEO audit runs, oldest first.",
      inputSchema: {},
    },
    async () => json(await listSeoAudits())
  );

  server.registerTool(
    "get_target_keywords",
    {
      title: "Get target keywords",
      description: "The keywords the store wants to rank for, each optionally pinned to a page.",
      inputSchema: {},
    },
    async () => json(await getTargetKeywords())
  );

  server.registerTool(
    "set_target_keywords",
    {
      title: "Set target keywords",
      description:
        "Replaces the target keyword list. Pin a keyword to the page that should rank for it " +
        "with `path` (e.g. \"/products/custom-car-show-board\"). Audits draft tasks for targets " +
        "that don't rank yet.",
      inputSchema: {
        targets: z.array(z.object({ keyword: z.string().min(1), path: z.string().optional() })),
      },
    },
    async ({ targets }) => {
      await setTargetKeywords(targets);
      return json(await getTargetKeywords());
    }
  );

  server.registerTool(
    "list_agent_tasks",
    {
      title: "List agent tasks",
      description:
        "Lists SEO tasks for agents, highest priority first. Agents should look for status " +
        "'approved' and their task type, then call claim_agent_task.",
      inputSchema: {
        status: taskStatus.optional(),
        type: taskType.optional(),
        limit: z.number().int().positive().max(500).optional(),
      },
    },
    async ({ status, type, limit }) => {
      const rank = { high: 0, medium: 1, low: 2 };
      const tasks = (await listTasks())
        .filter((t) => (!status || t.status === status) && (!type || t.type === type))
        .sort(
          (a, b) =>
            rank[a.priority] - rank[b.priority] ||
            b.estimatedMonthlyClicks - a.estimatedMonthlyClicks
        );
      return json(tasks.slice(0, limit ?? 50));
    }
  );

  server.registerTool(
    "get_agent_task",
    {
      title: "Get an agent task",
      description: "Full detail for one task: brief, keywords, evidence, status and result.",
      inputSchema: { taskId: z.string() },
    },
    async ({ taskId }) => {
      const task = await getTask(taskId);
      return task ? json(task) : errorResult(`Task not found: ${taskId}`);
    }
  );

  server.registerTool(
    "approve_agent_task",
    {
      title: "Approve an agent task",
      description:
        "Human review gate: approves a pending (or failed) task so an agent may claim it.",
      inputSchema: {
        taskId: z.string(),
        reviewedBy: z.string().optional(),
        reviewNote: z.string().optional(),
      },
    },
    async ({ taskId, reviewedBy, reviewNote }) =>
      guarded(() => approveTask(taskId, reviewedBy, reviewNote))
  );

  server.registerTool(
    "reject_agent_task",
    {
      title: "Reject an agent task",
      description:
        "Rejects a task. Audits won't draft the same task again for 30 days.",
      inputSchema: {
        taskId: z.string(),
        reviewedBy: z.string().optional(),
        reviewNote: z.string().optional(),
      },
    },
    async ({ taskId, reviewedBy, reviewNote }) =>
      guarded(() => rejectTask(taskId, reviewedBy, reviewNote))
  );

  server.registerTool(
    "claim_agent_task",
    {
      title: "Claim an agent task",
      description:
        "For agents: takes an approved task so no other agent works on it. Refuses tasks that " +
        "aren't approved.",
      inputSchema: { taskId: z.string(), agent: z.string().min(1).describe("Agent name.") },
    },
    async ({ taskId, agent }) => guarded(() => claimTask(taskId, agent))
  );

  server.registerTool(
    "complete_agent_task",
    {
      title: "Complete an agent task",
      description:
        "For agents: reports the result of a task you claimed, as 'done' or 'failed', with a " +
        "summary and an optional link (draft doc, PR, spreadsheet).",
      inputSchema: {
        taskId: z.string(),
        agent: z.string().min(1),
        outcome: z.enum(["done", "failed"]),
        resultSummary: z.string().min(1),
        resultUrl: z.string().url().optional(),
      },
    },
    async ({ taskId, agent, outcome, resultSummary, resultUrl }) =>
      guarded(() => completeTask(taskId, agent, outcome, resultSummary, resultUrl))
  );
}
