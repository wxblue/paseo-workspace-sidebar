import type { AgentRef, PluginHostSummary, ProjectRef, WorkspaceRef } from "@getpaseo/plugin/client";

export type RowRef = ProjectRef | WorkspaceRef | AgentRef;
export type ProjectGroup = ProjectRef | { kind: "ungrouped"; hostId: string; key: string };

export function projectKey(workspace: { hostId: string; project: ProjectRef | null }) {
  return workspace.project?.key ?? "ungrouped:" + workspace.hostId;
}

export function withUngrouped(projects: readonly ProjectRef[], workspaces: Groups<WorkspaceRef>): ProjectGroup[] {
  const result: ProjectGroup[] = [...projects];
  for (const [key, items] of workspaces) {
    if (items.length && key === projectKey({ hostId: items[0].hostId, project: null })) {
      result.push({ kind: "ungrouped", key, hostId: items[0].hostId });
    }
  }
  return result;
}
type Groups<Ref> = ReadonlyMap<string, readonly Ref[]>;

export interface TreeRow {
  ref: RowRef | ProjectGroup;
  expandable: boolean;
  expanded: boolean;
}

export interface HostHeader {
  key: string;
  hostId: string;
  label: string;
  online: boolean;
  expanded: boolean;
}

export interface TreeData {
  projects: readonly ProjectGroup[];
  workspaces: Groups<WorkspaceRef>;
  agents: Groups<AgentRef>;
}

// Locating a filtered-out session must not expose unrelated hidden rows or
// change the selection range to include them.
export function includeTarget(tree: TreeData, filtered: TreeData, target: string, path: string[]): TreeData {
  const [, projectKey, workspaceKey] = path;
  const contains = (refs: readonly RowRef[] | undefined, key: string) => refs?.some(ref => ref.key === key);
  const children = filtered.workspaces.get(projectKey);
  const sessions = filtered.agents.get(workspaceKey);
  const project = tree.projects.find(p => p.key === projectKey);
  if (!project || !contains(tree.workspaces.get(projectKey), workspaceKey)) return filtered;
  if (target !== workspaceKey && !contains(tree.agents.get(workspaceKey), target)) return filtered;
  if (filtered.projects.includes(project) && contains(children, workspaceKey)
    && (target === workspaceKey || contains(sessions, target))) return filtered;
  const workspaces = new Map(filtered.workspaces);
  const agents = new Map(filtered.agents);
  const included = filtered.projects.includes(project);
  workspaces.set(projectKey, (tree.workspaces.get(projectKey) ?? []).filter(w =>
    w.key === workspaceKey || (included && contains(children, w.key))));
  agents.set(workspaceKey, (tree.agents.get(workspaceKey) ?? []).filter(a =>
    a.key === target || (included && contains(sessions, a.key))));
  return { projects: tree.projects.filter(p => p === project || filtered.projects.includes(p)), workspaces, agents };
}

export function groupRefs<Ref>(
  groups: readonly { key: string; items: readonly Ref[] }[],
): Groups<Ref> {
  return new Map(groups.map(({ key, items }) => [key, items]));
}

export function sortProjects(
  projects: readonly ProjectRef[],
  order: "dictionary" | "recent",
  recent: ReadonlyMap<string, string>,
) {
  if (order === "dictionary") return projects;
  const original = new Map(projects.map((project, index) => [project.key, index]));
  return [...projects].sort((left, right) =>
    (recent.get(right.key) ?? "").localeCompare(recent.get(left.key) ?? "")
    || (original.get(left.key)! - original.get(right.key)!));
}

export function visibleRows(
  projects: readonly ProjectGroup[],
  workspaces: Groups<WorkspaceRef>,
  agents: Groups<AgentRef>,
  closedProjects: ReadonlySet<string>,
  openWorkspaces: ReadonlySet<string>,
  collapsedResults?: ReadonlySet<string>,
): TreeRow[] {
  const rows: TreeRow[] = [];
  for (const project of projects) {
    const children = workspaces.get(project.key) ?? [];
    const expanded = children.length > 0 && !(collapsedResults ?? closedProjects).has(project.key);
    rows.push({ ref: project, expandable: children.length > 0, expanded });
    if (!expanded) continue;

    for (const workspace of children) {
      const sessions = agents.get(workspace.key) ?? [];
      const workspaceExpanded = sessions.length > 0 && (collapsedResults
        ? !collapsedResults.has(workspace.key)
        : openWorkspaces.has(workspace.key));
      rows.push({ ref: workspace, expandable: sessions.length > 0, expanded: workspaceExpanded });
      if (!workspaceExpanded) continue;

      for (const session of sessions) {
        rows.push({ ref: session, expandable: false, expanded: false });
      }
    }
  }
  return rows;
}

export function hostKey(hostId: string) {
  return "host:" + hostId;
}

export function withHostHeaders(
  rows: readonly TreeRow[],
  hosts: readonly PluginHostSummary[],
  collapsed: ReadonlySet<string>,
): readonly (TreeRow | HostHeader)[] {
  const byHost = new Map<string, TreeRow[]>();
  for (const row of rows) {
    const hostRows = byHost.get(row.ref.hostId);
    if (hostRows) hostRows.push(row);
    else byHost.set(row.ref.hostId, [row]);
  }
  if (hosts.length < 2 && byHost.size < 2) return rows;

  const known = new Map(hosts.map((host) => [host.serverId, host]));
  const order = new Set([...known.keys(), ...byHost.keys()]);
  const sections: (TreeRow | HostHeader)[] = [];
  for (const hostId of order) {
    const children = byHost.get(hostId);
    if (!children) continue;
    const host = known.get(hostId);
    const key = hostKey(hostId);
    const expanded = !collapsed.has(key);
    sections.push({
      key,
      hostId,
      label: host?.label.trim() || hostId,
      online: host?.status === "online",
      expanded,
    });
    if (!expanded) continue;
    for (const row of children) sections.push(row);
  }
  return sections;
}

export function workspaceLabel(workspace: {
  branch: string | null;
  title: string | null;
  directory: string;
  name: string;
}) {
  const directoryName = workspace.directory.split(/[\\/]/).filter(Boolean).at(-1);
  const base = workspace.branch?.trim() || directoryName || workspace.name;
  const title = workspace.title?.trim();
  return { base, label: title ? `${base} (${title})` : base };
}
