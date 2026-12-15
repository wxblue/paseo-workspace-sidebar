import type { PluginAgentSnapshot } from "@getpaseo/plugin";

export const SESSION_STATUSES = ["needs_input", "failed", "running", "waiting", "attention", "done"] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];

export function aggregateGroupStatuses(workspaceGroups: readonly { key: string }[]) {
  const statuses = new Map<string, SessionStatus>();
  for (const { key } of workspaceGroups) {
    const [groupKey, status] = JSON.parse(key) as [string, SessionStatus];
    const current = statuses.get(groupKey);
    if (!current || SESSION_STATUSES.indexOf(status) < SESSION_STATUSES.indexOf(current)) {
      statuses.set(groupKey, status);
    }
  }
  return statuses;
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
  return agent.status === "running" || agent.status === "initializing" || isWorking(sessionStatus(agent));
}
