import { useAgents, useProjects, useWorkspaces, type PluginHostSummary } from "@getpaseo/plugin/client";
import { useMemo, type ReactNode } from "react";
import { filterTree, type SidebarFilters } from "./filter";
import { sessionStatus, type SessionStatus } from "./status";
import type { TreeData } from "./tree";

function indexGroups<Ref extends { key: string }, Value>(
  groups: readonly { key: string; items: readonly Ref[] }[],
  read: (group: string, ref: Ref) => Value,
) {
  const index = new Map<string, Value>();
  for (const group of groups) {
    for (const ref of group.items) index.set(ref.key, read(group.key, ref));
  }
  return index;
}

export function FilterResults({ data, query, filters, hosts, children }: {
  data: TreeData;
  query: string;
  filters: SidebarFilters;
  hosts: readonly PluginHostSummary[];
  children(result: TreeData): ReactNode;
}) {
  const projects = useProjects({ groupBy: ({ displayName, rootPath }) => displayName + " " + rootPath });
  const workspaces = useWorkspaces({
    where: (workspace) => !workspace.background,
    groupBy: ({ branch, title, name, directory, labels }) => JSON.stringify([[branch, title, name, directory].join(" "), labels]),
  });
  const sessions = useAgents({
    where: (agent) => !agent.background,
    groupBy: (agent) => JSON.stringify([agent.title ?? "", agent.provider, sessionStatus(agent)]),
  });

  const index = useMemo(() => {
    const hostLabels = new Map(hosts.map(({ serverId, label }) => [serverId, label]));
    const workspaceText = new Map<string, string>();
    const workspaceLabels = new Map<string, string[]>();
    for (const group of workspaces) {
      const [text, labels] = JSON.parse(group.key) as [string, string[]];
      for (const workspace of group.items) {
        workspaceText.set(workspace.key, text);
        workspaceLabels.set(workspace.key, labels);
      }
    }
    return {
      projectText: indexGroups(projects, (text, ref) => text + " " + (hostLabels.get(ref.hostId) ?? "")),
      workspaceText, workspaceLabels,
      session: indexGroups(sessions, (key) => {
        const [title, provider, status] = JSON.parse(key) as [string, string, SessionStatus];
        return { text: title + " " + provider, provider, status };
      }),
    };
  }, [hosts, projects, workspaces, sessions]);
  const filtered = useMemo(() => filterTree(data, filters, query, index), [data, filters, query, index]);
  return children(filtered);
}
