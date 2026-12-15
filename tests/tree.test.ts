import assert from "node:assert/strict";
import test from "node:test";
import { groupRefs, hostKey, visibleRows, withHostHeaders, workspaceLabel, type HostHeader } from "../client/tree";
import { EMPTY_FILTERS, filterTree, type FilterIndex } from "../client/filter";
import { aggregateGroupStatuses, isAgentActive, sessionStatus, type SessionStatus } from "../client/status";

function ref<Kind extends "project" | "workspace" | "agent">(kind: Kind, id: string, hostId = "one") {
  return { kind, id, hostId, key: hostId + "/" + kind + "/" + id };
}

test("workspace labels preserve the branch and append only a populated title", () => {
  const workspace = { branch: "feature/payment", title: "支付重试", directory: "D:\\checkout\\gateway", name: "legacy" };
  assert.deepEqual(workspaceLabel(workspace), { base: "feature/payment", label: "feature/payment (支付重试)" });
  assert.equal(workspaceLabel({ ...workspace, title: null }).label, "feature/payment");
  assert.equal(workspaceLabel({ ...workspace, title: " \t " }).label, "feature/payment");
  assert.equal(workspaceLabel({ ...workspace, branch: null }).label, "gateway (支付重试)");
  assert.equal(workspaceLabel({ ...workspace, branch: null, directory: "/src/folder/" }).label, "folder (支付重试)");
});

test("workspaces stay distinct and every session is a third-level row", () => {
  const project = ref("project", "p");
  const otherHost = ref("project", "p", "two");
  const workspace = ref("workspace", "w");
  const sameBranch = ref("workspace", "w2");
  const otherWorkspace = ref("workspace", "w", "two");
  const parent = ref("agent", "parent");
  const child = ref("agent", "child");
  const single = ref("agent", "single", "two");
  const workspaceGroups = groupRefs([
    { key: project.key, items: [workspace, sameBranch] },
    { key: otherHost.key, items: [otherWorkspace] },
  ]);
  const agentGroups = groupRefs([
    { key: workspace.key, items: [parent, child] },
    { key: otherWorkspace.key, items: [single] },
  ]);

  const expanded = new Set([workspace.key, otherWorkspace.key]);
  const rows = visibleRows([project, otherHost], workspaceGroups, agentGroups, new Set(), expanded);
  assert.deepEqual(rows.map((row) => row.ref), [
    project, workspace, parent, child, sameBranch, otherHost, otherWorkspace, single,
  ]);
  assert.equal(rows.find(({ ref: item }) => item === sameBranch)?.expandable, false);
  assert.equal(rows.find(({ ref: item }) => item === child)?.expandable, false);

  const collapsed = visibleRows([project, otherHost], workspaceGroups, agentGroups, new Set([project.key]), new Set());
  assert.deepEqual(collapsed.map((row) => row.ref), [project, otherHost, otherWorkspace]);
});

test("host sections follow app order and keep identically identified projects separate", () => {
  const localProject = ref("project", "p", "local");
  const remoteProject = ref("project", "p", "remote");
  const extraProject = ref("project", "p2", "local");
  const hosts = [
    { serverId: "remote", label: "Build server", status: "online" as const },
    { serverId: "local", label: "Desktop", status: "online" as const },
  ];
  const rows = visibleRows([localProject, remoteProject, extraProject], new Map(), new Map(), new Set(), new Set());
  assert.deepEqual(withHostHeaders(rows, hosts, new Set()).map((row) => "ref" in row ? row.ref.key : row.label), [
    "Build server", remoteProject.key, "Desktop", localProject.key, extraProject.key,
  ]);
  const collapsed = new Set([hostKey("local")]);
  assert.deepEqual(withHostHeaders(rows, hosts, collapsed).map((row) => "ref" in row ? row.ref.key : row.expanded),
    [true, remoteProject.key, false]);
  assert.deepEqual(withHostHeaders(rows.slice(0, 1), [hosts[1]], collapsed), rows.slice(0, 1));

  const headers = withHostHeaders(rows, hosts, new Set()).filter((row): row is HostHeader => "hostId" in row);
  const filtered = withHostHeaders([rows[1]], [...hosts].reverse(), new Set([hostKey("remote")]));
  assert.deepEqual(filtered, [{ ...headers[0], expanded: false }]);
});

test("text and selected project, host, provider, and status filter the same session path", () => {
  const localProject = ref("project", "gateway", "laptop");
  const remoteProject = ref("project", "gateway", "build");
  const localWorkspace = ref("workspace", "release", "laptop");
  const remoteWorkspace = ref("workspace", "release", "build");
  const codex = ref("agent", "codex", "laptop");
  const claude = ref("agent", "claude", "laptop");
  const remoteCodex = ref("agent", "codex", "build");
  const tree = {
    projects: [localProject, remoteProject],
    workspaces: new Map([[localProject.key, [localWorkspace]], [remoteProject.key, [remoteWorkspace]]]),
    agents: new Map([[localWorkspace.key, [codex, claude]], [remoteWorkspace.key, [remoteCodex]]]),
  };
  const index: FilterIndex = {
    projectText: new Map([[localProject.key, "Laptop Gateway"], [remoteProject.key, "Build Gateway"]]),
    workspaceText: new Map([[localWorkspace.key, "Release"], [remoteWorkspace.key, "Release"]]),
    session: new Map([
      [codex.key, { text: "Redis repair", provider: "codex", status: "running" }],
      [claude.key, { text: "Redis repair", provider: "claude", status: "running" }],
      [remoteCodex.key, { text: "Redis repair", provider: "codex", status: "done" }],
    ]),
  };
  const combined = filterTree(tree, {
    hosts: ["laptop"], projects: [localProject.key, remoteProject.key], providers: ["codex"], statuses: ["running"],
  }, "GATEWAY release Redis", index);
  const expanded = visibleRows(combined.projects, combined.workspaces, combined.agents, new Set(), new Set(), new Set());
  assert.deepEqual(expanded.map((row) => row.ref.key), [localProject.key, localWorkspace.key, codex.key]);
  assert.deepEqual(filterTree(tree, { ...EMPTY_FILTERS, projects: [remoteProject.key] }, "", index).projects, [remoteProject]);
  assert.deepEqual(filterTree(tree, { ...EMPTY_FILTERS, providers: ["codex"], statuses: ["failed"] }, "", index).projects, []);
  const collapsed = visibleRows(combined.projects, combined.workspaces, combined.agents, new Set(), new Set(), new Set([localWorkspace.key]));
  assert.deepEqual(collapsed.map((row) => row.ref.key), [localProject.key, localWorkspace.key]);
});

test("session indicators distinguish unread errors, permission requests, and background activity", () => {
  assert.equal(sessionStatus({
    status: "running", attentionReason: "permission", requiresAttention: true, backgroundWork: { count: 0 },
  }), "needs_input");
  assert.equal(sessionStatus({
    status: "idle", attentionReason: null, requiresAttention: false, backgroundWork: { count: 1 },
  }), "waiting");
  assert.equal(sessionStatus({ status: "error", attentionReason: "error", requiresAttention: false }), "done");
  assert.equal(sessionStatus({ status: "error", attentionReason: "error", requiresAttention: true }), "failed");
  assert.equal(sessionStatus({ status: "running", pendingPermissions: [{}] }), "needs_input");
  assert.equal(sessionStatus({ status: "idle", backgroundWork: { count: 1, runningCount: 0 } }), "done");
  assert.equal(sessionStatus({ status: "idle", waitingOn: 1 }), "waiting");
  assert.ok(isAgentActive({ status: "running", attentionReason: "error", requiresAttention: true }));
});

test("collapsed hosts and projects use their most urgent workspace status", () => {
  const local = ref("project", "p", "local");
  const remote = ref("project", "p", "remote");
  const waiting = ref("project", "waiting", "local");
  const group = (projectKey: string, status: SessionStatus) => ({ key: JSON.stringify([projectKey, status]) });
  const grouped = [
    group(local.key, "running"),
    group(local.key, "attention"),
    group(remote.key, "failed"),
    group(remote.key, "needs_input"),
    group(waiting.key, "attention"),
    group(waiting.key, "waiting"),
    group(hostKey("local"), "waiting"),
    group(hostKey("local"), "running"),
    group(hostKey("remote"), "needs_input"),
  ];
  assert.deepEqual(aggregateGroupStatuses(grouped), new Map([
    [local.key, "running"], [remote.key, "needs_input"], [waiting.key, "waiting"],
    [hostKey("local"), "running"], [hostKey("remote"), "needs_input"],
  ]));
});
