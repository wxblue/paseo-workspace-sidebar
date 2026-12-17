import assert from "node:assert/strict";
import test from "node:test";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { projectMembersMatch } from "../server/projects";

test("project removal checks every page and rejects changed membership even when totals match", async () => {
  const expected = { projectId: "p", hostId: "host", rootPath: "/repo", workspaceIds: ["w1", "w2"], agentIds: ["a", "b"] };
  function page<T>(entries: T[], nextCursor: string | null = null) {
    return { entries, pageInfo: { nextCursor, hasMore: !!nextCursor } };
  }
  const paseo = {
    workspaces: { list: async ({ page: { cursor } }: { page: { cursor?: string } }) =>
      cursor ? page([{ projectId: "p", id: "w1" }]) : page([{ projectId: "p", id: "w2" }], "second") },
    agents: { list: async ({ page: { cursor }, filter }: { page: { cursor?: string }; filter: { projectKeys?: string[] } }) => {
      if (filter.projectKeys && !filter.projectKeys.includes(expected.projectId)) return page([]);
      return cursor ? page([{ agent: { id: "a", workspaceId: "w2" } }]) : page([
        { agent: { id: "b", workspaceId: "w1" } },
        { agent: { id: "ignored", workspaceId: "other" } },
        { agent: { id: "old", workspaceId: "w2", archivedAt: "2026-12-12" } },
      ], "next");
    } },
  } as unknown as PluginHandlerContext["paseo"];
  assert.ok(await projectMembersMatch(paseo, expected));
  assert.ok(await projectMembersMatch(paseo, expected, "host:host:/repo"));
  assert.ok(!await projectMembersMatch(paseo, { ...expected, workspaceIds: ["w1", "old"] }));
  assert.ok(!await projectMembersMatch(paseo, { ...expected, agentIds: ["a", "old"] }));
  assert.ok(!await projectMembersMatch(paseo, { ...expected, agentIds: ["a"] }));
});
