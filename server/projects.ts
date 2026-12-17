import { execCommand, type PluginHandlerContext } from "@getpaseo/plugin/server";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { sameMembers, type removeProject } from "../shared/projects";

type Request = RpcInput<typeof removeProject>;

// Compare identities, not just totals. Replacing one workspace or session
// with another must invalidate the original confirmation as well.
export async function projectMembersMatch(paseo: PluginHandlerContext["paseo"], input: Request, projectKey?: string) {
  const workspaceIds: string[] = [];
  let cursor: string | undefined;
  do {
    const { entries, pageInfo } = await paseo.workspaces.list({
      filter: { projectId: input.projectId, includeBackground: true }, page: { limit: 200, cursor },
    });
    for (const workspace of entries) {
      if (workspace.projectId === input.projectId) workspaceIds.push(workspace.id);
    }
    cursor = pageInfo.nextCursor ?? undefined;
  } while (cursor);
  if (!sameMembers(input.workspaceIds, workspaceIds)) return false;
  const workspaces = new Set(workspaceIds);
  const agentIds: string[] = [];
  if (workspaces.size) {
    // The agent directory may use the project ID as its placement key,
    // whereas the project descriptor also exposes a host-qualified path.
    const projectKeys = projectKey ? [input.projectId, projectKey] : undefined;
    do {
      const { entries, pageInfo } = await paseo.agents.list({
        filter: { projectKeys, includeBackground: true },
        page: { limit: 200, cursor },
      });
      for (const { agent } of entries) {
        if (agent.workspaceId && workspaces.has(agent.workspaceId) && !agent.archivedAt) agentIds.push(agent.id);
      }
      cursor = pageInfo.nextCursor ?? undefined;
    } while (cursor);
  }
  return sameMembers(input.agentIds, agentIds);
}

const removing = new Set<string>();

export async function removeRegisteredProject(
  input: Request,
  { paseo }: PluginHandlerContext,
): Promise<RpcOutput<typeof removeProject>> {
  const home = process.env.PASEO_HOME;
  if (!home) return { ok: false, error: "removeFailed" };
  if (removing.has(input.projectId)) return { ok: false, error: "removingProject" };
  removing.add(input.projectId);
  try {
    if ((await paseo.hosts.list()).self.serverId !== input.hostId) return { ok: false, error: "wrongHost" };
    const { projects } = await paseo.projects.list();
    const project = projects.find((item) => item.projectId === input.projectId);
    if (!project || project.projectRootPath !== input.rootPath) return { ok: false, error: "projectChanged" };
    if (!await projectMembersMatch(paseo, input, project.projectKey)) return { ok: false, error: "projectChanged" };
    // The CLI uses the same daemon removal operation as the built-in sidebar.
    await execCommand("paseo", ["project", "delete", project.projectId, "--home", home, "--json"], { timeout: 20_000 });
    return { ok: true };
  } catch {
    return { ok: false, error: "removeFailed" };
  } finally {
    removing.delete(input.projectId);
  }
}
