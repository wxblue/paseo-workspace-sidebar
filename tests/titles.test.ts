import assert from "node:assert/strict";
import test from "node:test";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { readConversation } from "../server/conversation";
import { generatedTitle, metadataCandidates } from "../server/generation";
import { createTitleService } from "../server/titles";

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
  return { workspace, agents, reads, writes, seen, paseo, service };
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
  const { workspace, agents, reads, writes, seen, paseo, service } = fixture();
  t.after(service.dispose);
  assert.deepEqual(await service.suggest(paseo, agentRequest), { ok: true, title: "New a" });
  assert.deepEqual(seen, [{ source: "a", messages: ["Task for a", "Follow-up for a"] }]);
  assert.deepEqual(await service.rename(paseo, { ...agentRequest, title: "New a" }), { ok: true });
  assert.equal(agents.get("a")?.title, "New a");
  assert.equal(agents.get("b")?.title, "Other");
  assert.equal(workspace.title, "Workspace");
  assert.deepEqual(writes, ["a"]);

  assert.deepEqual(await service.suggest(paseo, workspaceRequest), { ok: true, title: "New b" });
  assert.deepEqual(reads, ["a", "b"]);
  assert.deepEqual(seen[1], { source: "b", messages: ["Task for b", "Follow-up for b"] });
  assert.deepEqual(await service.rename(paseo, { ...workspaceRequest, title: "New b" }), { ok: true });
  assert.equal(workspace.title, "New b");
  assert.equal(agents.get("b")?.title, "Other");
  assert.deepEqual(await service.rename(paseo, { ...workspaceRequest, expectedTitle: "New b", title: null }), { ok: true });
  assert.equal(workspace.title, null);
});

test("misrouted requests, empty conversations, archived targets, and stale titles cannot write", async (t) => {
  const { agents, reads, writes, seen, paseo, service } = fixture();
  t.after(service.dispose);
  assert.deepEqual(await service.suggest(paseo, { ...agentRequest, hostId: "foreign" }), { ok: false, error: "wrongHost" });
  assert.deepEqual(await service.suggest(paseo, { ...agentRequest, sourceAgentId: "b" }), { ok: false, error: "unavailable" });
  assert.deepEqual(await service.suggest(paseo, { ...workspaceRequest, sourceAgentId: "foreign" }), { ok: false, error: "unavailable" });
  assert.deepEqual(reads, []);
  assert.deepEqual(await service.suggest(paseo, { ...workspaceRequest, sourceAgentId: "empty" }), { ok: false, error: "empty" });
  assert.deepEqual(seen, []);

  const draft = await service.suggest(paseo, agentRequest);
  assert.equal(draft.ok, true);
  agents.get("a")!.title = "Manual change";
  assert.deepEqual(await service.rename(paseo, { ...agentRequest, title: "New a" }), { ok: false, error: "changed" });
  agents.get("a")!.archivedAt = "2026-12-11T00:00:00Z";
  assert.deepEqual(await service.rename(paseo, { ...agentRequest, expectedTitle: "Manual change", title: "New a" }), { ok: false, error: "unavailable" });
  assert.deepEqual(writes, []);
});

test("concurrent suggestions share the per-row lock and release it", async (t) => {
  const { paseo, service } = fixture();
  t.after(service.dispose);
  const first = service.suggest(paseo, agentRequest);
  assert.deepEqual(await service.suggest(paseo, agentRequest), { ok: false, error: "busy" });
  assert.equal((await first).ok, true);
  assert.equal((await service.suggest(paseo, agentRequest)).ok, true);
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
