import type { SessionStatus } from "./status";
import type { TreeData } from "./tree";
import { labelKey } from "./labels";

export interface SidebarFilters {
  hosts: readonly string[];
  projects: readonly string[];
  providers: readonly string[];
  statuses: readonly SessionStatus[];
  labels: readonly string[];
}

export const EMPTY_FILTERS: SidebarFilters = { hosts: [], projects: [], providers: [], statuses: [], labels: [] };

export interface FilterIndex {
  projectText: ReadonlyMap<string, string>;
  workspaceText: ReadonlyMap<string, string>;
  workspaceLabels: ReadonlyMap<string, readonly string[]>;
  session: ReadonlyMap<string, { text: string; provider: string; status: SessionStatus }>;
}

export function filterTree({ projects, workspaces, agents }: TreeData, filters: SidebarFilters, query: string, index: FilterIndex): TreeData {
  const hosts = new Set(filters.hosts);
  const selectedProjects = new Set(filters.projects);
  const providers = new Set(filters.providers);
  const statuses = new Set(filters.statuses);
  const labels = new Set(filters.labels.map(labelKey));
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  const sessionsOnly = providers.size > 0 || statuses.size > 0;
  const matchesText = (text: string) => {
    const lower = text.toLowerCase();
    return tokens.every((token) => lower.includes(token));
  };

  const allowedProjects = projects.filter((project) =>
    (!hosts.size || hosts.has(project.hostId)) && (!selectedProjects.size || selectedProjects.has(project.key)));
  if (tokens.length === 0 && !sessionsOnly && !labels.size) return { projects: allowedProjects, workspaces, agents };

  const keptProjects: typeof allowedProjects = [];
  const keptWorkspaces: Map<string, NonNullable<ReturnType<typeof workspaces.get>>> = new Map();
  const keptAgents: Map<string, NonNullable<ReturnType<typeof agents.get>>> = new Map();
  for (const project of allowedProjects) {
    const projectText = index.projectText.get(project.key) ?? "";
    const projectWorkspaces = (workspaces.get(project.key) ?? []).filter((workspace) => {
      const names = index.workspaceLabels.get(workspace.key) ?? [];
      if (labels.size) {
        const keys = names.map(labelKey).filter(Boolean);
        if (keys.length ? !keys.some((key) => labels.has(key)) : !labels.has("")) return false;
      }
      const workspaceText = [projectText, index.workspaceText.get(workspace.key), ...names].join(" ");
      const workspaceAgents = (agents.get(workspace.key) ?? []).filter((agent) => {
        const candidate = index.session.get(agent.key);
        return candidate
          && (!providers.size || providers.has(candidate.provider))
          && (!statuses.size || statuses.has(candidate.status))
          && matchesText(workspaceText + " " + candidate.text);
      });
      keptAgents.set(workspace.key, workspaceAgents);
      return workspaceAgents.length > 0 || (!sessionsOnly && matchesText(workspaceText));
    });
    if (projectWorkspaces.length || (!sessionsOnly && !labels.size && matchesText(projectText))) {
      keptProjects.push(project);
      keptWorkspaces.set(project.key, projectWorkspaces);
    }
  }
  return { projects: keptProjects, workspaces: keptWorkspaces, agents: keptAgents };
}
