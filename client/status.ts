import type { PluginAgentSnapshot } from "@getpaseo/plugin";
import type { AgentRef, WorkspaceRef } from "@getpaseo/plugin/client";
import { hostKey } from "./tree";

export const SESSION_STATUSES = ["needs_input", "failed", "running", "waiting", "attention", "done"] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];

export type Task = { agent: AgentRef; workspace: WorkspaceRef; status: Exclude<SessionStatus, "done"> };
export type GroupStatus = { status: SessionStatus; count: number };
export const needsReview = (status: SessionStatus) =>
  status === "needs_input" || status === "failed" || status === "attention";

export function summarizeTasks(
  workspaces: ReadonlyMap<string, readonly WorkspaceRef[]>,
  sessions: readonly { key: string; items: readonly AgentRef[] }[],
  indicators: readonly { key: string; items: readonly WorkspaceRef[] }[] = [],
) {
  const tasks: Task[] = [];
  const groups = new Map<string, GroupStatus>();
  const parents = new Map<string, { workspace: WorkspaceRef; project: string }>();
  for (const [project, entries] of workspaces) {
    for (const workspace of entries) parents.set(workspace.key, { workspace, project });
  }
  function addBadge(key: string, status: SessionStatus, count: number) {
    const current = groups.get(key);
    if (!current || SESSION_STATUSES.indexOf(status) < SESSION_STATUSES.indexOf(current.status)) {
      groups.set(key, { status, count });
    } else if (current.status === status) current.count += count;
  }
  let pending = 0;
  for (const group of sessions) {
    const [workspaceKey, status] = JSON.parse(group.key) as [string, SessionStatus];
    const parent = parents.get(workspaceKey);
    if (!parent || status === "done") continue;
    const { workspace, project } = parent;
    for (const agent of group.items) tasks.push({ agent, workspace, status });
    if (needsReview(status)) pending += group.items.length;
    for (const key of [workspaceKey, project, hostKey(workspace.hostId)]) addBadge(key, status, group.items.length);
  }
  // A workspace can arrive before its sessions. Propagate its native badge
  // without inventing a task or counting the workspace as another session.
  for (const { key, items } of indicators) {
    const status = SESSION_STATUSES.find(value => value === key);
    if (!status || status === "done") continue;
    for (const workspace of items) {
      const parent = parents.get(workspace.key);
      if (!parent || groups.has(workspace.key)) continue;
      addBadge(parent.project, status, 0);
      addBadge(hostKey(workspace.hostId), status, 0);
    }
  }
  return { tasks, groups, pending };
}

type AgentActivity = Pick<PluginAgentSnapshot, "status"> & {
  attentionReason?: PluginAgentSnapshot["attentionReason"];
  requiresAttention?: boolean;
  pendingPermissions?: readonly unknown[] | null;
  backgroundWork?: { count: number; runningCount?: number } | null;
  waitingOn?: number | null;
};

export function sessionStatus(agent: AgentActivity): SessionStatus {
  if (agent.attentionReason === "permission" || agent.pendingPermissions?.length) return "needs_input";
  if (agent.requiresAttention && agent.attentionReason === "error") return "failed";
  if (agent.status === "running" || agent.status === "initializing") return "running";
  const waiting = agent.waitingOn ?? agent.backgroundWork?.runningCount ?? agent.backgroundWork?.count ?? 0;
  if (waiting > 0) return "waiting";
  return agent.requiresAttention ? "attention" : "done";
}

export function isWorking(status: SessionStatus) {
  return status === "running" || status === "needs_input" || status === "waiting";
}

export function isAgentActive(agent: AgentActivity) {
  // An unread error can outrank ongoing work in the displayed status.
  // Check each activity source independently before allowing an archive.
  const background = agent.backgroundWork;
  return agent.status === "running" || agent.status === "initializing"
    || agent.attentionReason === "permission" || !!agent.pendingPermissions?.length
    || (agent.waitingOn ?? 0) > 0 || (background?.runningCount ?? background?.count ?? 0) > 0;
}
