import assert from "node:assert/strict";
import test from "node:test";
import { groupRefs, hostKey, sortProjects, visibleRows, withHostHeaders, workspaceLabel, type HostHeader } from "../client/tree";
import { EMPTY_FILTERS, filterTree, type FilterIndex } from "../client/filter";
import { labelChoices, labelHue } from "../client/labels";
import { summarizeTasks, isAgentActive, sessionStatus, type SessionStatus } from "../client/status";
import { archiveSelected, selectWorkspace } from "../client/selection";
import { activityKey, activityTimes, compareChildren, projectSortPreferences } from "../client/project-sort";
import { createSessionPrompts } from "../client/session-prompts";
import { includeTarget, projectKey, withUngrouped } from "../client/tree";
import { recordEnd } from "../shared/activity";
import { registerActivity } from "../server/activity";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { PluginPaseoApi, WorkspaceRef } from "@getpaseo/plugin/client";

function ref<Kind extends "project" | "workspace" | "agent">(kind: Kind, id: string, hostId = "one") {
  return { kind, id, hostId, key: hostId + "/" + kind + "/" + id };
}

test("ranges use the visible host order and retain hidden selections", () => {
  const a = ref("workspace", "same", "one");
  const b = ref("workspace", "two");
  const c = ref("workspace", "same", "other");
  const order = [a, b, c];
  const start = selectWorkspace(null, c, true, order);
  const range = selectWorkspace(start, a, true, order);
  assert.deepEqual([...range.refs.keys()], [c.key, a.key, b.key]);
  const hidden = selectWorkspace(start, a, true, [a, b]);
  assert.deepEqual([...hidden.refs.values()], [c, a]);
  assert.deepEqual([...selectWorkspace(hidden, a, false, [a]).refs.values()], [c]);
});

test("archive checks host and live activity again and only retries remaining workspaces", async () => {
  const rows = ["ok", "offline", "gone", "busy", "started", "failure"].map((host) => ref("workspace", "w", host));
  const selection = { anchor: rows[0].key, refs: new Map(rows.map((row) => [row.key, row])) };
  let retry = false;
  let started = false;
  const calls: string[] = [];
  const workspaces = {
    ref({ id, hostId }: WorkspaceRef) {
      return {
        async refresh() {
          if (!retry && hostId === "gone") return null;
          if (!retry && hostId === "started") started = true;
          return { id, status: !retry && hostId === "busy" ? "running" : "done" };
        },
        async archive() {
          calls.push(hostId);
          if (!retry && hostId === "failure") throw new Error("failed");
          return { workspaceId: id, error: null };
        },
      };
    },
  } as unknown as PluginPaseoApi["workspaces"];
  const first = await archiveSelected(selection, workspaces, ({ hostId }) => {
    if (hostId === "offline") return "offline";
    if (hostId === "started" && started) return "busyWorkspace";
  });
  assert.deepEqual(calls, ["ok", "failure"]);
  assert.deepEqual([...first.errors.values()], ["offline", "unavailable", "busyWorkspace", "busyWorkspace", "archiveError"]);
  retry = true;
  const result = await archiveSelected({ ...selection, refs: first.remaining }, workspaces, () => undefined);
  assert.equal(result.remaining.size, 0);
  assert.deepEqual(calls.slice(2), rows.slice(1).map((row) => row.hostId));
});

test("batch archive protects background work even when an unread error masks activity", async () => {
  const row = ref("workspace", "w");
  const selection = selectWorkspace(null, row, false, [row]);
  const failed = { status: "error", attentionReason: "error", requiresAttention: true } as const;
  const calls: string[] = [];
  const workspaces = { ref: () => ({
    refresh: async () => ({ id: row.id, status: "failed" }),
    archive: async () => { calls.push(row.id); return { workspaceId: row.id }; },
  }) } as unknown as PluginPaseoApi["workspaces"];
  for (const work of [
    { backgroundWork: { count: 1 } },
    { backgroundWork: { count: 1, runningCount: 1 }, waitingOn: 0 },
    { backgroundWork: { count: 1, runningCount: 0 }, waitingOn: 1 },
  ]) {
    const agent = { ...failed, ...work };
    assert.equal(sessionStatus(agent), "failed");
    const result = await archiveSelected(selection, workspaces, () => isAgentActive(agent) ? "busyWorkspace" : undefined);
    assert.equal(result.errors.get(row.key), "busyWorkspace");
    assert.ok(result.remaining.has(row.key));
  }
  assert.deepEqual(calls, []);
  assert.ok(isAgentActive({ ...failed, pendingPermissions: [{}] }));
  assert.ok(!isAgentActive({ ...failed, backgroundWork: { count: 2, runningCount: 0 } }));
  await archiveSelected(selection, workspaces, () => isAgentActive(failed) ? "busyWorkspace" : undefined);
  assert.deepEqual(calls, [row.id]);
});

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

test("ungrouped sections are host-local, searchable, last and disappear after assignment", () => {
  const project = ref("project", "example");
  const x = ref("workspace", "one");
  const y = ref("workspace", "one", "other");
  const keys = [x, y].map(w => projectKey({ hostId: w.hostId, project: null }));
  const workspaces = new Map([[keys[0], [x]], [keys[1], [y]]]);
  const projects = withUngrouped([project], workspaces);
  assert.deepEqual(projects.map(p => p.key), [project.key, ...keys]);
  const index = { projectText: new Map([[keys[1], "Ungrouped other"]]),
    workspaceText: new Map(), workspaceLabels: new Map(), session: new Map() };
  const data = { projects, workspaces, agents: new Map() };
  const filtered = filterTree(data, { ...EMPTY_FILTERS, projects: [keys[1]] }, "ungrouped", index);
  assert.deepEqual(filtered.projects, [projects[2]]);
  assert.deepEqual(filtered.workspaces.get(keys[1]), [y]);
  workspaces.delete(keys[0]);
  workspaces.set(projectKey({ hostId: x.hostId, project }), [x]);
  assert.deepEqual(withUngrouped([project], workspaces), [project, projects[2]]);
});

test("task totals count sessions once and aggregate only the most urgent badge at each level", () => {
  const w = ref("workspace", "w"), z = ref("workspace", "z", "other");
  const items = ["needs_input", "needs_input", "failed", "attention", "running", "waiting", "done"].map((status, i) =>
    ({ key: JSON.stringify([w.key, status]), items: [ref("agent", String(i))] }));
  items.push({ key: JSON.stringify([z.key, "running"]), items: [ref("agent", "0", z.hostId)] });
  const summary = summarizeTasks(new Map([["p", [w]], ["q", [z]]]), items);
  assert.equal(summary.pending, 4);
  assert.equal(summary.tasks.length, 7);
  for (const key of ["p", w.key, hostKey(w.hostId)]) {
    assert.deepEqual(summary.groups.get(key), { status: "needs_input", count: 2 });
  }
  assert.deepEqual(summary.groups.get(hostKey(z.hostId)), { status: "running", count: 1 });
});

test("native workspace badges reach folded ancestors before agent data arrives, without inflating task counts", () => {
  const w = ref("workspace", "pending");
  const workspaces = new Map([["p", [w]]]);
  const indicators = [{ key: "needs_input", items: [w] }];
  const loading = summarizeTasks(workspaces, [], indicators);
  assert.equal(loading.groups.get("p")?.status, "needs_input");
  assert.equal(loading.groups.get(hostKey(w.hostId))?.status, "needs_input");
  assert.equal(loading.pending, 0);
  assert.equal(loading.tasks.length, 0);
  const loaded = summarizeTasks(workspaces, [
    { key: JSON.stringify([w.key, "running"]), items: [ref("agent", "a")] },
  ], indicators);
  assert.deepEqual(loaded.groups.get("p"), { status: "running", count: 1 });
});

test("v0.3 project preference, pin priority and all child sort orders", () => {
  assert.deepEqual(projectSortPreferences.schema.parse({ order: "recent" }),
    { order: "recent", workspace: "newest", session: "oldest" });
  const rows = ["Bravo", "Alpha", "Zulu"].map((title, index) => ({
    title, createdAt: "0" + index, ref: ref("agent", title), pin: index === 2 ? "01" : null,
  }));
  const stamps = new Map([[rows[0].ref.key, "09"], [rows[1].ref.key, "07"]]);
  const order = (mode: Parameters<typeof compareChildren>[0]) => [...rows].sort((a, b) =>
    compareChildren(mode, a, b, r => r.pin, r => r.title, stamps)).map(r => r.title);
  assert.deepEqual(order("dictionary"), ["Zulu", "Alpha", "Bravo"]);
  assert.deepEqual(order("recent"), ["Zulu", "Bravo", "Alpha"]);
  assert.deepEqual(order("oldest"), ["Zulu", "Bravo", "Alpha"]);
  assert.deepEqual(order("newest"), ["Zulu", "Alpha", "Bravo"]);
});

test("a prompt advances its own session, workspace and project without touching siblings", () => {
  const a = ref("agent", "a"), b = ref("agent", "b");
  const w = ref("workspace", "w"), z = ref("workspace", "z");
  const times = activityTimes([{ key: JSON.stringify(["p", "06"]), items: [w] },
    { key: JSON.stringify(["p", "03"]), items: [z] }], new Map([[w.key, [a, b]]]),
    new Map([[activityKey(b.hostId, b.id), "05"]]), new Map([[activityKey(a.hostId, a.id), "06"]]));
  assert.deepEqual([...times.sessions.values()], ["06", "05"]);
  assert.deepEqual([...times.folders.values()], ["06", "03"]);
  assert.equal(times.projects.get("p"), "06");
});

test("toggling session recency cannot reorder parents while the two SDK snapshots are out of sync", () => {
  const w = ref("workspace", "one"), a = ref("agent", "a");
  const key = activityKey(a.hostId, a.id);
  const times = (prompts: Map<string, string>) => activityTimes(
    [{ key: JSON.stringify(["p", "03"]), items: [w] }], new Map([[w.key, [a]]]),
    new Map([[key, "05"]]), prompts);
  const before = times(new Map()), after = times(new Map([[key, "09"]]));
  assert.equal(after.sessions.get(a.key), "09");
  assert.equal(before.folders.get(w.key), "05");
  assert.deepEqual(after.folders, before.folders);
  assert.deepEqual(after.projects, before.projects);
});

test("reconnecting one host keeps other session timestamps and ignores late pages from the previous connection", async () => {
  const connections: string[] = [], released: string[] = [];
  const entry = (at: string) => ({ entries: [{ agent: { id: "same", lastUserMessageAt: at } }], pageInfo: {} });
  let finish!: (page: ReturnType<typeof entry>) => void;
  const late = new Promise<ReturnType<typeof entry>>(resolve => { finish = resolve; });
  let oldSignal: AbortSignal | undefined;
  function client(id: string) {
    const first = !connections.includes(id) && id === "remote";
    connections.push(id);
    return { agents: { list: async ({ page, signal }: { page: { cursor?: string }; signal: AbortSignal }) => {
      if (page.cursor) { oldSignal = signal; return late; }
      return {
        ...entry(id === "local" ? "05" : first ? "01" : "03"), pageInfo: { nextCursor: first ? "next" : null },
        subscription: { subscribe: () => () => {}, release: async () => { released.push(id); } },
      };
    } } };
  }
  const snapshots: Map<string, string>[] = [];
  const sources = createSessionPrompts(client as unknown as Parameters<typeof createSessionPrompts>[0], values => snapshots.push(values));
  sources.sync(new Set(["local", "remote"]));
  await Promise.resolve();
  sources.sync(new Set(["local"]));
  assert.equal(oldSignal?.aborted, true);
  assert.equal(snapshots.at(-1)?.size, 1);
  sources.sync(new Set(["remote", "local"]));
  await Promise.resolve();
  finish(entry("99"));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(connections, ["local", "remote", "remote"]);
  assert.ok(snapshots.every(times => times.get(activityKey("local", "same")) === "05"));
  assert.equal(snapshots.at(-1)?.get(activityKey("remote", "same")), "03");
  sources.sync(new Set());
  assert.equal(snapshots.at(-1)?.size, 0);
  sources.dispose();
  assert.deepEqual(released, ["remote", "local", "remote"]);
});

test("projects can sort by recent activity while keeping dictionary order as default", () => {
  const first = ref("project", "first");
  const second = ref("project", "second");
  const third = ref("project", "third");
  const projects = [first, second, third];
  const recent = new Map([[first.key, "2026-12-18T10:00:00Z"], [second.key, "2026-12-19T10:00:00Z"]]);
  assert.deepEqual(sortProjects(projects, "dictionary", recent), projects);
  assert.deepEqual(sortProjects(projects, "recent", recent), [second, first, third]);
});

test("prompt times and confirmed completions sort independently of rendered agent status", () => {
  const a = ref("project", "a"), b = ref("project", "b", "other");
  const wa = ref("workspace", "w"), wb = ref("workspace", "w", "other");
  const aa = ref("agent", "agent"), ab = ref("agent", "agent", "other");
  const agents = new Map([[wa.key, [aa]], [wb.key, [ab]]]);
  const turns = new Map<string, string>();
  function snapshot(promptA: string, promptB: string) {
    const recent = activityTimes([
      { key: JSON.stringify([a.key, promptA]), items: [wa] },
      { key: JSON.stringify([b.key, promptB]), items: [wb] },
    ], agents, turns, new Map());
    return sortProjects([a, b], "recent", recent.projects);
  }
  assert.deepEqual(snapshot("01", "03"), [b, a]);
  assert.deepEqual(snapshot("05", "03"), [a, b]);
  assert.deepEqual(snapshot("05", "06"), [b, a]);
  recordEnd(turns, activityKey(aa.hostId, aa.id), "09");
  recordEnd(turns, activityKey(aa.hostId, aa.id), "04");
  assert.deepEqual(snapshot("05", "06"), [a, b]);
  recordEnd(turns, activityKey(ab.hostId, ab.id), "11");
  assert.deepEqual(snapshot("05", "06"), [b, a]);
  agents.delete(wb.key);
  assert.deepEqual(snapshot("05", "06"), [a, b]);
});

test("only successful foreground turns are replayed to a reconnecting sidebar", async () => {
  let finish!: (event: { agent: { id: string; background: boolean }; outcome: { kind: string } }) => Promise<void>;
  const events: { hostId: string; entries: [string, string][] }[] = [];
  let watch!: (input: object, context: object) => void;
  const dispose = registerActivity({
    addHook(name: string, callback: typeof finish) {
      assert.equal(name, "agent.turn.after");
      finish = callback;
      return () => {};
    },
    handle(_: unknown, callback: typeof watch) { watch = callback; },
  } as unknown as PluginServerContext);
  const send = (id: string, kind: string, background = false) =>
    finish({ agent: { id, background }, outcome: { kind } });
  await send("ok", "completed");
  await send("canceled", "canceled");
  await send("failed", "failed");
  await send("hidden", "completed", true);
  const connect = (signal: AbortSignal) => watch({}, {
    signal,
    paseo: { hosts: { list: async () => ({ self: { serverId: "local" } }) } },
    push: async (event: typeof events[number]) => events.push(event),
  });
  const controller = new AbortController();
  connect(controller.signal);
  await send("ignored", "canceled");
  await send("live", "completed");
  controller.abort();
  await send("closed", "completed");
  connect(new AbortController().signal);
  dispose();
  await Promise.resolve();
  assert.deepEqual(events.map(({ hostId, entries }) => [hostId, entries.map(([id]) => id)]),
    [["local", ["ok"]], ["local", ["live"]]]);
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
    workspaceLabels: new Map([[localWorkspace.key, ["QA"]], [remoteWorkspace.key, ["Release"]]]),
    projectText: new Map([[localProject.key, "Laptop Gateway"], [remoteProject.key, "Build Gateway"]]),
    workspaceText: new Map([[localWorkspace.key, "Release"], [remoteWorkspace.key, "Release"]]),
    session: new Map([
      [codex.key, { text: "Redis repair", provider: "codex", status: "running" }],
      [claude.key, { text: "Redis repair", provider: "claude", status: "running" }],
      [remoteCodex.key, { text: "Redis repair", provider: "codex", status: "done" }],
    ]),
  };
  const combined = filterTree(tree, {
    hosts: ["laptop"], projects: [localProject.key, remoteProject.key], providers: ["codex"], statuses: ["running"], labels: ["qa"],
  }, "GATEWAY release Redis", index);
  const expanded = visibleRows(combined.projects, combined.workspaces, combined.agents, new Set(), new Set(), new Set());
  assert.deepEqual(expanded.map((row) => row.ref.key), [localProject.key, localWorkspace.key, codex.key]);
  assert.deepEqual(filterTree(tree, { ...EMPTY_FILTERS, projects: [remoteProject.key] }, "", index).projects, [remoteProject]);
  assert.deepEqual(filterTree(tree, { ...EMPTY_FILTERS, providers: ["codex"], statuses: ["failed"] }, "", index).projects, []);
  const collapsed = visibleRows(combined.projects, combined.workspaces, combined.agents, new Set(), new Set(), new Set([localWorkspace.key]));
  assert.deepEqual(collapsed.map((row) => row.ref.key), [localProject.key, localWorkspace.key]);
});

test("label filters merge host names, match any selection and include empty workspaces", () => {
  const p = ref("project", "one");
  const q = ref("project", "two", "remote");
  const a = ref("workspace", "same");
  const b = ref("workspace", "same", "remote");
  const empty = ref("workspace", "empty");
  const tree = { projects: [p, q], workspaces: new Map([[p.key, [a, empty]], [q.key, [b]]]), agents: new Map() };
  const index = { projectText: new Map(), session: new Map(), workspaceText: new Map(),
    workspaceLabels: new Map([[a.key, ["In  Progress", "Hot"]], [b.key, ["in progress"]], [empty.key, [" "]]]) };
  const filtered = (labels: string[], query = "") => filterTree(tree, { ...EMPTY_FILTERS, labels }, query, index);
  assert.deepEqual(labelChoices(["In  Progress", " in progress ", " "]), [{ key: "in progress", name: "In Progress" }]);
  assert.equal(labelHue("In  Progress"), labelHue(" IN progress "));
  assert.deepEqual(filtered(["in progress"]).projects, [p, q]);
  assert.deepEqual(filtered([""]).workspaces.get(p.key), [empty]);
  assert.deepEqual(filtered(["hot", ""]).workspaces.get(p.key), [a, empty]);
  assert.deepEqual(filtered(["hot", ""]).projects, [p]);
  assert.deepEqual(filtered(["hot"], "progress").workspaces.get(p.key), [a]);
  assert.deepEqual(filtered(["missing"]).projects, []);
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
  const workspaces = new Map<string, WorkspaceRef[]>();
  function group(project: typeof local, status: SessionStatus) {
    const workspace = ref("workspace", project.id + status, project.hostId);
    workspaces.set(project.key, [...(workspaces.get(project.key) ?? []), workspace]);
    return { key: JSON.stringify([workspace.key, status]), items: [ref("agent", workspace.id, project.hostId)] };
  }
  const grouped = [
    group(local, "running"), group(local, "attention"),
    group(remote, "failed"), group(remote, "needs_input"),
    group(waiting, "attention"), group(waiting, "waiting"),
  ];
  const { groups } = summarizeTasks(workspaces, grouped);
  const statuses = new Map([...groups].filter(([key]) => workspaces.has(key) || key.startsWith("host:"))
    .map(([key, group]) => [key, group.status]));
  assert.deepEqual(statuses, new Map([
    [local.key, "running"], [remote.key, "needs_input"], [waiting.key, "waiting"],
    [hostKey("local"), "running"], [hostKey("remote"), "needs_input"],
  ]));
});

test("locating a hidden session restores just that path, even when project filters retain full child maps", () => {
  const project = ref("project", "p"), other = ref("project", "q");
  const w = ref("workspace", "w"), sibling = ref("workspace", "other");
  const target = ref("agent", "target"), hidden = ref("agent", "hidden");
  const tree = { projects: [project, other], workspaces: new Map([[project.key, [w, sibling]]]),
    agents: new Map([[w.key, [target, hidden]]]) };
  const filtered = { ...tree, projects: [other] };
  const path = [hostKey(w.hostId), project.key, w.key];
  const result = includeTarget(tree, filtered, target.key, path);
  assert.deepEqual(result.projects, tree.projects);
  assert.deepEqual(result.workspaces.get(project.key), [w]);
  assert.deepEqual(result.agents.get(w.key), [target]);
  assert.deepEqual(filtered.agents.get(w.key), [target, hidden]);
  assert.equal(includeTarget(tree, filtered, "gone", path), filtered);
  assert.equal(includeTarget(tree, result, target.key, path), result);
});
