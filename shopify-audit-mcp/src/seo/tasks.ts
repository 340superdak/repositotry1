import type { AgentTask, AgentTaskStatus } from "../types.js";
import { getTask, updateTask } from "./store.js";

// Lifecycle: pending -> approved | rejected   (a human, via MCP tools)
//            approved -> claimed              (an agent)
//            claimed  -> done | failed        (the agent that claimed it)
// A failed task can be re-approved by a human to send it back to the queue.

export class TaskStateError extends Error {}

async function requireStatus(taskId: string, allowed: AgentTaskStatus[]): Promise<AgentTask> {
  const task = await getTask(taskId);
  if (!task) throw new TaskStateError(`Task not found: ${taskId}`);
  if (!allowed.includes(task.status)) {
    throw new TaskStateError(
      `Task ${taskId} is "${task.status}"; this step needs ${allowed.map((s) => `"${s}"`).join(" or ")}.`
    );
  }
  return task;
}

export async function approveTask(taskId: string, reviewedBy?: string, reviewNote?: string) {
  await requireStatus(taskId, ["pending", "failed"]);
  return updateTask(taskId, {
    status: "approved",
    reviewedAt: new Date().toISOString(),
    reviewedBy,
    reviewNote,
    claimedBy: undefined,
    claimedAt: undefined,
  });
}

export async function rejectTask(taskId: string, reviewedBy?: string, reviewNote?: string) {
  await requireStatus(taskId, ["pending", "approved", "failed"]);
  return updateTask(taskId, {
    status: "rejected",
    reviewedAt: new Date().toISOString(),
    reviewedBy,
    reviewNote,
  });
}

/** An agent takes an approved task. Only approved tasks can be claimed. */
export async function claimTask(taskId: string, agent: string) {
  await requireStatus(taskId, ["approved"]);
  return updateTask(taskId, {
    status: "claimed",
    claimedBy: agent,
    claimedAt: new Date().toISOString(),
  });
}

/** The claiming agent reports back. Another agent can't close someone else's task. */
export async function completeTask(
  taskId: string,
  agent: string,
  outcome: "done" | "failed",
  resultSummary: string,
  resultUrl?: string
) {
  const task = await requireStatus(taskId, ["claimed"]);
  if (task.claimedBy !== agent) {
    throw new TaskStateError(`Task ${taskId} is claimed by "${task.claimedBy}", not "${agent}".`);
  }
  return updateTask(taskId, {
    status: outcome,
    completedAt: new Date().toISOString(),
    resultSummary,
    resultUrl,
  });
}
