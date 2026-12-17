import assert from "node:assert/strict";
import test from "node:test";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { readConversation } from "../server/conversation";
import { generatedTitle, metadataCandidates } from "../server/generation";
import { createTitleService } from "../server/titles";
import type { SuggestRequest } from "../shared/titles";
import { createRenameTasks } from "../client/rename-tasks";

function fixture() {
  const workspace = { id: "ws", title: "Workspace", archivingAt: null };
  const agents = new Map([
    ["a", { id: "a", workspaceId: "ws", title: "Old", archivedAt: null as string | null }],
    ["b", { id: "b", workspaceId: "ws", title: "Other", archivedAt: null as string | null }],
    ["foreign", { id: "foreign", workspaceId: "other", title: "Foreign", archivedAt: null as string | null }],
    ["empty", { id: "empty", workspaceId: "ws", title: "Empty", archivedAt: null as string | null }],
  ]);
  const reads: string[] = [];
  const paseo = {
    hosts: { list: async () => ({ self: { serverId: "host" } }) },
    workspaces: { ref: (id: string) => ({
      refresh: async () => id === workspace.id ? { ...workspace } : null,
      setTitle: async (title: string | null) => { Object.assign(workspace, { title }); },
    }) },
    agents: { ref: (id: string) => ({
      refresh: async () => agents.has(id) ? { agent: { ...agents.get(id) } } : null,
      timeline: {
        refetch: async () => {
          reads.push(id);
          const task = { type: "user_message", text: "Task for " + id };
          const followup = { type: "user_message", text: "Follow-up for " + id };
          const ack = { type: "user_message", text: "继续。" };
          const tool = { type: "tool_call", text: "Tool output" };
          const items = [task, ack, tool, followup];
          return { entries: (id === "empty" ? [ack, tool] : items).map((item, seqStart) => ({ item, seqStart })), error: null };
        },
      },
    }) },
  } as unknown as PluginHandlerContext["paseo"];
  const writes: string[] = [];
  const seen: Array<{ source: string; messages: readonly string[] }> = [];
  const service = createTitleService({
    generateTitle: async (_paseo, source, messages) => {
      seen.push({ source: source.id, messages });
      return { title: "New " + source.id };
    },
    updateAgentTitle: async (id, title) => {
      writes.push(id);
      agents.get(id)!.title = title;
    },
  });
  async function automatic(input: SuggestRequest) {
    const job = service.start(paseo, input);
    return job.ok ? service.wait(job.jobId) : job;
  }
  return { workspace, agents, reads, writes, seen, paseo, service, automatic };
}

const agentRequest = {
  hostId: "host",
  target: { kind: "agent" as const, id: "a" },
  expectedTitle: "Old",
  sourceAgentId: "a",
};
const workspaceRequest = {
  hostId: "host",
  target: { kind: "workspace" as const, id: "ws" },
  expectedTitle: "Workspace",
  sourceAgentId: "b",
};

test("only the chosen conversation is read and only the chosen title is written", async (t) => {
  const { workspace, agents, reads, writes, seen, paseo, service, automatic } = fixture();
  t.after(service.dispose);
  assert.deepEqual(await automatic(agentRequest), { ok: true });
  assert.deepEqual(seen, [{ source: "a", messages: ["Task for a", "Follow-up for a"] }]);
  assert.equal(agents.get("a")?.title, "New a");
  assert.equal(agents.get("b")?.title, "Other");
  assert.equal(workspace.title, "Workspace");
  assert.deepEqual(writes, ["a"]);

  assert.deepEqual(await automatic(workspaceRequest), { ok: true });
  assert.deepEqual(reads, ["a", "b"]);
  assert.deepEqual(seen[1], { source: "b", messages: ["Task for b", "Follow-up for b"] });
  assert.equal(workspace.title, "New b");
  assert.equal(agents.get("b")?.title, "Other");
  assert.deepEqual(await service.rename(paseo, { ...workspaceRequest, expectedTitle: "New b", title: null }), { ok: true });
  assert.equal(workspace.title, null);
});

test("misrouted requests, empty conversations, archived targets, and stale titles cannot write", async (t) => {
  const { agents, reads, writes, seen, paseo, service, automatic } = fixture();
  t.after(service.dispose);
  assert.deepEqual(await automatic({ ...agentRequest, hostId: "foreign" }), { ok: false, error: "wrongHost" });
  assert.deepEqual(await automatic({ ...agentRequest, sourceAgentId: "b" }), { ok: false, error: "unavailable" });
  assert.deepEqual(await automatic({ ...workspaceRequest, sourceAgentId: "foreign" }), { ok: false, error: "unavailable" });
  assert.deepEqual(reads, []);
  assert.deepEqual(await automatic({ ...workspaceRequest, sourceAgentId: "empty" }), { ok: false, error: "empty" });
  assert.deepEqual(seen, []);

  agents.get("a")!.title = "Manual change";
  assert.deepEqual(await service.rename(paseo, { ...agentRequest, title: "New a" }), { ok: false, error: "changed" });
  agents.get("a")!.archivedAt = "2026-12-11T00:00:00Z";
  assert.deepEqual(await service.rename(paseo, { ...agentRequest, expectedTitle: "Manual change", title: "New a" }), { ok: false, error: "unavailable" });
  assert.deepEqual(writes, []);
});

test("automatic and manual writes share a lock through generation and save", async (t) => {
  const { paseo, service, automatic } = fixture();
  t.after(service.dispose);
  const active: string[][] = [];
  service.watch(new AbortController().signal, async (keys) => { active.push(keys); });
  const first = automatic(agentRequest);
  const second = automatic(workspaceRequest);
  assert.equal(active.at(-1)?.length, 2);
  assert.deepEqual(await automatic(agentRequest), { ok: false, error: "busy" });
  assert.deepEqual(await service.rename(paseo, { ...agentRequest, title: "Other" }), { ok: false, error: "busy" });
  assert.deepEqual(await Promise.all([first, second]), [{ ok: true }, { ok: true }]);
  assert.deepEqual(active.at(-1), []);
  const manual = service.rename(paseo, { ...agentRequest, expectedTitle: "New a", title: "Old" });
  assert.deepEqual(await automatic(agentRequest), { ok: false, error: "busy" });
  assert.deepEqual(await manual, { ok: true });
  assert.deepEqual(await automatic(agentRequest), { ok: true });
});

for (const mode of ["manual", "ai"] as const) {
  test(mode + " timeout retains the workspace lock until the outstanding write settles", async (t) => {
    const { paseo, workspace, service, automatic } = fixture();
    t.after(service.dispose);
    const handle = paseo.workspaces.ref("ws");
    let finish!: () => void;
    const delayed = new Promise<void>((resolve) => { finish = resolve; });
    let writes = 0;
    const api = {
      ...paseo,
      workspaces: { ref: () => ({
        ...handle,
        async setTitle(title: string) {
          writes++;
          await delayed;
          if (mode === "ai") throw new Error("late rejection");
          workspace.title = title;
        },
      }) },
    } as unknown as PluginHandlerContext["paseo"];
    const active: string[][] = [];
    service.watch(new AbortController().signal, async (keys) => { active.push(keys); });
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const request = { ...workspaceRequest, title: "Delayed" };
    const first = mode === "manual" ? service.rename(api, request) : (async () => {
      const job = service.start(api, workspaceRequest);
      assert.ok(job.ok);
      return service.wait(job.jobId);
    })();
    await new Promise<void>((done) => setImmediate(done));
    assert.equal(writes, 1);
    t.mock.timers.tick(12_000);
    t.mock.timers.reset();
    assert.deepEqual(await first, { ok: false, error: "connection" });
    assert.deepEqual(await service.rename(api, request), { ok: false, error: "busy" });
    assert.deepEqual(await automatic(workspaceRequest), { ok: false, error: "busy" });
    assert.equal(active.at(-1)?.length, mode === "ai" ? 1 : 0);
    assert.deepEqual(await automatic(agentRequest), { ok: true });
    finish();
    await new Promise<void>((done) => setImmediate(done));
    assert.deepEqual(active.at(-1), []);
    assert.equal(writes, 1);
    if (mode === "manual") {
      assert.deepEqual(await service.rename(paseo, request), { ok: false, error: "changed" });
    }
    assert.deepEqual(await service.rename(paseo, { ...request, expectedTitle: workspace.title, title: "Latest" }), { ok: true });
    assert.equal(workspace.title, "Latest");
  });
}

test("background failures release the lock and recheck external title changes", async (t) => {
  const { paseo, agents } = fixture();
  let attempt = 0;
  const service = createTitleService({
    async generateTitle() {
      attempt++;
      if (attempt === 1) return { error: "timeout" };
      if (attempt === 2) throw new Error("provider offline");
      if (attempt === 3) agents.get("a")!.title = "External change";
      return { title: "New title" };
    },
    async updateAgentTitle() {
      assert.deepEqual(service.start(paseo, agentRequest), { ok: false, error: "busy" });
      throw new Error("CLI error");
    },
  });
  t.after(service.dispose);
  for (const error of ["timeout", "generationFailed", "changed", "saveFailed"]) {
    const job = service.start(paseo, { ...agentRequest, expectedTitle: agents.get("a")!.title });
    assert.ok(job.ok);
    assert.deepEqual(await service.wait(job.jobId), { ok: false, error });
  }
  assert.equal(agents.get("a")!.title, "External change");
});

test("client tasks survive row unmounts, deduplicate clicks and queue failures in completion order", async () => {
  const replies: Array<(result: { ok: boolean; error?: string }) => void> = [];
  const rpc = () => new Promise<{ ok: boolean; error?: string }>((resolve) => replies.push(resolve));
  const tasks = createRenameTasks({ rpc } as Parameters<typeof createRenameTasks>[0]);
  const target = (hostId: string) => ({
    reference: { id: "same", kind: "agent" as const, hostId, key: hostId + "/same" },
    title: "Session", label: "Session",
  });
  const unsubscribe = tasks.subscribe(() => {});
  const first = tasks.start(target("one"), "same");
  unsubscribe();
  await tasks.start(target("one"), "same");
  const second = tasks.start(target("two"), "same");
  assert.equal(replies.length, 2);
  assert.equal(tasks.snapshot().pending.size, 2);
  replies[1]({ ok: false, error: "timeout" });
  await second;
  replies[0]({ ok: false, error: "saveFailed" });
  await first;
  assert.equal(tasks.snapshot().pending.size, 0);
  assert.deepEqual(tasks.snapshot().failures.map((f) => f.error), ["timeout", "saveFailed"]);
  const failure = tasks.snapshot().failures[0];
  tasks.dismiss(failure);
  tasks.dismiss(failure);
  assert.equal(tasks.snapshot().failures[0].error, "saveFailed");
  tasks.dispose();
});

function userMessage(seqStart: number, text: string) {
  return { seqStart, item: { type: "user_message", text } };
}

test("only the ten newest valid user messages are sent in chronological order across pages", async () => {
  const tasks = Array.from({ length: 12 }, (_, index) => userMessage(index, "Task " + index));
  const directions: string[] = [];
  const timeline = {
    async refetch({ direction }: { direction: string }) {
      directions.push(direction);
      assert.ok(directions.length <= 2);
      const entries = direction === "tail" ? [
        ...tasks.slice(7), userMessage(12, "继续。"), userMessage(13, "  "),
        { seqStart: 14, item: { type: "assistant_message", text: "Reply" } },
        userMessage(15, "  Task 10 "), userMessage(16, "OK!"),
      ] : tasks.slice(0, 8);
      return { entries, hasOlder: true, startCursor: { seq: entries[0].seqStart } };
    },
  } as unknown as Parameters<typeof readConversation>[0];
  const context = await readConversation(timeline, new AbortController().signal);
  assert.deepEqual(context, [...tasks.slice(3).map(({ item }) => item.text), "Task 10"]);
  assert.deepEqual(directions, ["tail", "before"]);
});

test("conversation and model output have bounded Unicode lengths", async () => {
  const entries = Array.from({ length: 9 }, (_, index) => userMessage(index, "短"));
  entries.push(userMessage(9, "🚀".repeat(4000)));
  const timeline = { refetch: async () => ({ entries }) } as unknown as Parameters<typeof readConversation>[0];
  const context = await readConversation(timeline, new AbortController().signal);
  assert.equal(context.length, 10);
  assert.equal(context[9], "🚀".repeat(2991));
  assert.equal(Array.from(context.join("")).length, 3000);
  assert.equal(generatedTitle('{"title":"支付\\n重试"}'), "支付 重试");
  assert.equal(Array.from(generatedTitle(JSON.stringify({ title: "🚀".repeat(60) }))!).length, 40);
  assert.equal(generatedTitle('{"title":""}'), null);
  assert.equal(generatedTitle("Unavailable"), null);
});

test("manual model configuration keeps its order and never uses automatic fallback", () => {
  const providers = [
    { provider: "codex", enabled: true, models: [{ id: "gpt-5.4-mini", label: "GPT Mini", isDefault: true, thinkingOptions: [{ id: "low" }] }] },
    { provider: "claude", enabled: true, models: [{ id: "haiku", label: "Haiku" }, { id: "sonnet", label: "Sonnet", isDefault: true }] },
    { provider: "disabled", enabled: false, models: [{ id: "disabled", label: "Disabled", isDefault: true }] },
  ] as unknown as Parameters<typeof metadataCandidates>[1];
  const source = { provider: "claude", model: "sonnet" };
  assert.deepEqual(metadataCandidates([], providers, source).map(({ model }) => model), [
    "haiku", "gpt-5.4-mini", "sonnet",
  ]);
  assert.deepEqual(metadataCandidates([
    { provider: "claude" }, { provider: "disabled", model: "disabled" }, { provider: "codex" },
  ], providers, source).map(({ model }) => model), ["sonnet", "gpt-5.4-mini"]);
  assert.deepEqual(metadataCandidates([{ provider: "unknown" }], providers, source), []);
});
