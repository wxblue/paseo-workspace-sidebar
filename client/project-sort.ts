import { defineSettings } from "@getpaseo/plugin";
import type { AgentRef, WorkspaceRef } from "@getpaseo/plugin/client";
import { z } from "zod";

const childOrder = z.enum(["dictionary", "recent", "newest", "oldest"]);
export type ChildOrder = z.infer<typeof childOrder>;
export const defaultOrder = { order: "dictionary", workspace: "newest", session: "oldest" } as const;

export const projectSortPreferences = defineSettings({
  id: "project-sort",
  scope: "device",
  version: 1,
  schema: z.object({
    order: z.enum(["dictionary", "recent"]).default("dictionary"),
    workspace: childOrder.default("newest"),
    session: childOrder.default("oldest"),
  }),
});

export type ProjectSortOrder = "dictionary" | "recent";
export type SortOptions = { order: ProjectSortOrder; workspace: ChildOrder; session: ChildOrder };

type SortItem = { ref: { key: string }; createdAt: string | null; title: string | null };
export function compareChildren<T extends SortItem>(
  mode: ChildOrder, a: T, b: T, pinned: (item: T) => string | null, label: (item: T) => string,
  recent: ReadonlyMap<string, string>,
) {
  const pin = (pinned(b) ?? "").localeCompare(pinned(a) ?? "");
  if (pin) return pin;
  if (mode === "dictionary") return label(a).localeCompare(label(b)) || a.ref.key.localeCompare(b.ref.key);
  if (mode === "recent") {
    const activity = (recent.get(b.ref.key) ?? "").localeCompare(recent.get(a.ref.key) ?? "");
    if (activity) return activity;
  }
  const byDate = a.createdAt && b.createdAt
    ? (mode === "oldest" ? 1 : -1) * a.createdAt.localeCompare(b.createdAt)
    : Number(!!b.createdAt) - Number(!!a.createdAt);
  return byDate || a.ref.key.localeCompare(b.ref.key);
}

type Groups<T> = readonly { key: string; items: readonly T[] }[];

export function activityKey(hostId: string, agentId: string) {
  return JSON.stringify([hostId, agentId]);
}

export function activityTimes(
  workspaces: Groups<WorkspaceRef>,
  agents: ReadonlyMap<string, readonly AgentRef[]>,
  turns: ReadonlyMap<string, string>,
  prompts: ReadonlyMap<string, string>,
) {
  const projects = new Map<string, string>();
  const folders = new Map<string, string>();
  const sessions = new Map<string, string>();
  for (const group of workspaces) {
    const [project, prompt] = JSON.parse(group.key) as [string, string | null];
    for (const workspace of group.items) {
      let latest = prompt ?? "";
      for (const agent of agents.get(workspace.key) ?? []) {
        const key = activityKey(agent.hostId, agent.id);
        const ended = turns.get(key) ?? "";
        const sent = prompts.get(key) ?? "";
        const stamp = sent > ended ? sent : ended;
        if (stamp) sessions.set(agent.key, stamp);
        // Parent levels already have lastPromptAt. Session timestamps are
        // subscribed only in one sort mode and can arrive on a different tick.
        if (ended > latest) latest = ended;
      }
      if (latest) folders.set(workspace.key, latest);
      if (latest > (projects.get(project) ?? "")) projects.set(project, latest);
    }
  }
  return { projects, folders, sessions };
}
