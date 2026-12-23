import { defineSettings } from "@getpaseo/plugin";
import type { AgentRef, WorkspaceRef } from "@getpaseo/plugin/client";
import { z } from "zod";

export const projectSortPreferences = defineSettings({
  id: "project-sort",
  scope: "device",
  version: 1,
  schema: z.object({
    order: z.enum(["dictionary", "recent"]).default("dictionary"),
  }),
});

export type ProjectSortOrder = "dictionary" | "recent";

type Groups<T> = readonly { key: string; items: readonly T[] }[];

export function activityKey(hostId: string, agentId: string) {
  return JSON.stringify([hostId, agentId]);
}

export function projectActivity(
  workspaces: Groups<WorkspaceRef>,
  agents: ReadonlyMap<string, readonly AgentRef[]>,
  turns: ReadonlyMap<string, string>,
) {
  const recent = new Map<string, string>();
  for (const group of workspaces) {
    const [project, prompt] = JSON.parse(group.key) as [string, string | null];
    let latest = recent.get(project) ?? "";
    if (prompt && prompt > latest) latest = prompt;
    for (const workspace of group.items) {
      for (const agent of agents.get(workspace.key) ?? []) {
        const endedAt = turns.get(activityKey(agent.hostId, agent.id));
        if (endedAt && endedAt > latest) latest = endedAt;
      }
    }
    if (latest) recent.set(project, latest);
  }
  return recent;
}
