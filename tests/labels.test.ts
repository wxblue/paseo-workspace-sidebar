import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyLabel, connectLabelClient, createLabelService, localEndpoint } from "../server/labels";
import { changedFilter, migrateFilters, type HostLabelChange } from "../client/labels";

const expected = { name: "Review", color: "violet" } as const;
const base = { hostId: "local", expected };

async function connectionFixture(t: TestContext) {
  const home = await mkdtemp(join(tmpdir(), "sidebar-credential-test-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const instance = { pid: 123, startedAt: "2026-12-17T00:00:00.000Z", serverId: "local", listen: "127.0.0.1:6767" };
  const lock = (patch = {}) => writeFile(join(home, "paseo.pid"), JSON.stringify({ ...instance, ...patch }));
  const credential = (text: string) => writeFile(join(home, "local-credential"), text);
  const token = "x".repeat(41) + "-_";
  await lock();
  await credential(token + "\n");
  const counts = { authenticated: 0, closed: 0 };
  const connect = (before = {}, after = {}, serverId = "local") => connectLabelClient(home, "local", (endpoint, options) => {
    assert.equal(endpoint, instance.listen);
    return {
      async connect() {
        await lock(before);
        const value = await options.localCredential!();
        counts.authenticated++;
        assert.equal(value, token);
        await lock(after);
      },
      getLastServerInfoMessage: () => ({ serverId, features: { workspaceLabels: true } }),
      close: async () => { counts.closed++; },
    } as ReturnType<Parameters<typeof connectLabelClient>[2]>;
  });
  return { connect, credential, counts, lock, home };
}

test("a published IPC endpoint never falls back to TCP or takes a credential", async (t) => {
  const { home, lock } = await connectionFixture(t);
  const tcp = () => assert.fail("unexpected TCP fallback");
  let ownerEndpoint = "\\\\.\\pipe\\paseo-owner-" + "a".repeat(32);
  if (process.platform !== "win32") {
    const before = process.env.XDG_RUNTIME_DIR;
    process.env.XDG_RUNTIME_DIR = home;
    t.after(() => {
      if (before === undefined) delete process.env.XDG_RUNTIME_DIR;
      else process.env.XDG_RUNTIME_DIR = before;
    });
    const directory = join(home, "paseo");
    await mkdir(directory, { mode: 0o700 });
    ownerEndpoint = join(directory, "owner-" + createHash("sha256").update(home).digest("hex").slice(0, 16) + ".sock");
    const server = createServer();
    await new Promise<void>((resolve, reject) => server.once("error", reject).listen(ownerEndpoint, resolve));
    t.after(() => { server.close(); });
    await chmod(ownerEndpoint, 0o600);
  }
  for (const invalid of ["", "127.0.0.1:6767", "ssh://remote", "/tmp/other.sock", ownerEndpoint + ".other"]) {
    await lock({ ownerEndpoint: invalid });
    await assert.rejects(connectLabelClient(home, "local", tcp, () => assert.fail("invalid IPC address")));
  }
  await lock({ ownerEndpoint });
  let closes = 0;
  type IpcFactory = NonNullable<Parameters<typeof connectLabelClient>[3]>;
  const factory: IpcFactory = (address, options) => {
    assert.equal(address, ownerEndpoint);
    assert.equal("legacyLocalCredential" in options || "localCredential" in options, false);
    return {
      connect: async () => {},
      getLastServerInfoMessage: () => ({ serverId: "local", features: { workspaceLabels: true } }),
      close: async () => { closes++; },
    } as unknown as ReturnType<IpcFactory>;
  };
  await (await connectLabelClient(home, "local", tcp, factory)).close();
  await assert.rejects(connectLabelClient(home, "other", tcp, factory));
  await assert.rejects(connectLabelClient(home, "local", tcp, (address, options) => {
    const client = factory(address, options);
    client.connect = async () => lock({ ownerEndpoint: ownerEndpoint + ".changed" });
    return client;
  }));
  assert.equal(closes, 2);
});

test("local label authentication rejects malformed credentials without sending or disclosing them", async (t) => {
  const { connect, credential, counts } = await connectionFixture(t);
  for (const value of ["", "a".repeat(42), "x".repeat(44), "a".repeat(42) + "+", "x".repeat(21) + "\n" + "x".repeat(21)]) {
    await credential(value);
    await assert.rejects(connect(), { message: "Local label catalog unavailable" });
  }
  assert.deepEqual(counts, { authenticated: 0, closed: 5 });
});

test("daemon identity must stay stable before authentication and after connection", async (t) => {
  const { connect, counts, lock } = await connectionFixture(t);
  for (const change of [{ pid: 456 }, { startedAt: "2026-12-17T00:00:01.000Z" },
    { listen: "127.0.0.1:6768" }, { serverId: "another" }]) {
    const before = counts.authenticated;
    await assert.rejects(connect(change));
    assert.equal(counts.authenticated, before);
    await lock();
    await assert.rejects(connect({}, change));
    assert.equal(counts.authenticated, before + 1);
    await lock();
  }
  await assert.rejects(connect({}, {}, "another"));
  assert.equal(counts.closed, 9);
  const client = await connect({}, { heartbeat: true });
  await client.close();
  assert.equal(counts.closed, 10);
});

test("catalog accepts only the serving host's local TCP endpoint", () => {
  const endpoint = (listen: unknown, serverId = "local") => localEndpoint({ listen, serverId }, "local");
  assert.equal(endpoint("tcp://localhost:6767"), "127.0.0.1:6767");
  assert.equal(endpoint("[::1]:8080"), "[::1]:8080");
  for (const value of [null, "127.0.0.1:0", "remote:6767", "localhost:65536", "localhost:80@remote:80"]) {
    assert.equal(endpoint(value), undefined);
  }
  assert.equal(endpoint("127.0.0.1:6767", "remote"), undefined);
});

test("host mismatch or host API failure leaves the catalog unavailable", async () => {
  const service = createLabelService();
  for (const list of [async () => ({ self: { serverId: "remote" } }), async () => { throw Error("offline"); }]) {
    const result = await service.manage({ ...base, action: { kind: "delete", count: 0 } },
      { paseo: { hosts: { list } } } as unknown as Parameters<typeof service.manage>[1]);
    assert.deepEqual(result, { ok: false, error: "labelUnavailable" });
  }
  service.dispose();
});

test("unloading during label connection setup closes the late connection without subscribing", async () => {
  let connected!: () => void;
  let started!: () => void;
  const opening = new Promise<void>((resolve) => { started = resolve; });
  const ready = new Promise<void>((resolve) => { connected = resolve; });
  let closes = 0;
  let subscriptions = 0;
  const service = createLabelService(async () => {
    started();
    await ready;
    return {
      close: async () => { closes++; },
      observeWorkspaceLabels() { subscriptions++; throw Error("late subscription"); },
    } as unknown as Awaited<ReturnType<NonNullable<Parameters<typeof createLabelService>[0]>>>;
  });
  const events: unknown[] = [];
  const watching = service.watch({
    signal: new AbortController().signal,
    paseo: { hosts: { list: async () => ({ self: { serverId: "local" } }) } },
    push: async (event: unknown) => { events.push(event); },
  } as unknown as Parameters<typeof service.watch>[0]);
  await opening;
  service.dispose();
  connected();
  await watching;
  assert.equal(subscriptions, 0);
  assert.deepEqual(events, []);
  assert.equal(closes, 1);
});

test("native edits reject stale metadata, name collisions and changed deletion counts", async () => {
  const writes: unknown[] = [];
  const client = {
    listWorkspaceLabels: async () => ({ labels: [expected, { name: "Needs review", color: "teal" }] }),
    inspectWorkspaceLabelDelete: async () => ({ affectedWorkspaceCount: 2 }),
    deleteWorkspaceLabel: async (input: unknown) => { writes.push(input); return { affectedWorkspaceCount: 2 }; },
    updateWorkspaceLabel: async (input: unknown) => { writes.push(input); return { affectedWorkspaceCount: 2 }; },
  } as unknown as Parameters<typeof applyLabel>[0];
  const edit = { kind: "edit", name: "Needs   REVIEW", color: "orange" } as const;
  assert.deepEqual(await applyLabel(client, { ...base, action: edit }), { ok: false, error: "labelConflict" });
  assert.deepEqual(await applyLabel(client, { ...base, expected: { ...expected, color: "pink" }, action: edit }),
    { ok: false, error: "labelChanged" });
  assert.deepEqual(await applyLabel(client, { ...base, action: { kind: "inspect" } }), { ok: true, count: 2 });
  assert.deepEqual(await applyLabel(client, { ...base, action: { kind: "delete", count: 1 } }),
    { ok: false, error: "labelChanged" });
  assert.equal(writes.length, 0);
  await applyLabel(client, { ...base, action: { ...edit, name: " New    title  " } });
  await applyLabel(client, { ...base, action: { kind: "delete", count: 2 } });
  assert.deepEqual(writes, [{ name: "Review", newName: "New title", color: "orange" }, { name: "Review" }]);
});

test("renaming and deleting keeps active filters for other hosts", () => {
  const selected = ["", "review"];
  assert.deepEqual(changedFilter(selected, "Review", "Done", true), ["", "review", "done"]);
  assert.deepEqual(changedFilter(selected, "Review", "Done", false), ["", "done"]);
  assert.deepEqual(changedFilter(selected, "review", undefined, false), [""]);
  assert.deepEqual(changedFilter(selected, "review", undefined, true), selected);
});

test("queued catalog edits migrate filters in order and preserve names used on other hosts", () => {
  const changes: HostLabelChange[] = [
    { hostId: "local", change: { kind: "rename", previousName: "Review", name: "In progress" } },
    { hostId: "local", change: { kind: "rename", previousName: "In progress", name: "Ready" } },
    { hostId: "local", change: { kind: "remove", name: "Old" } },
  ];
  const selected = ["", "review", "old"];
  const groups = [{ key: " REVIEW ", items: [{ hostId: "remote" }] }, { key: "Old", items: [{ hostId: "local" }] }];
  assert.deepEqual(migrateFilters(selected, changes, groups), ["", "review", "ready"]);
  assert.deepEqual(migrateFilters(selected, changes, []), ["", "ready"]);
  assert.deepEqual(migrateFilters(selected, [...changes, { hostId: "local", change: { kind: "remove", name: "Ready" } }], []), [""]);
});

test("a label observer emits renames and removals and clears native data on disconnect", async () => {
  let disconnect = () => {};
  let update!: (event: unknown) => void;
  let closes = 0;
  const events: unknown[] = [];
  const service = createLabelService(async () => ({
    close: async () => { closes++; },
    subscribeConnectionStatus(listener: (change: { status: string }) => void) {
      disconnect = () => listener({ status: "disconnected" });
    },
    observeWorkspaceLabels: () => ({
      ready: Promise.resolve(),
      subscribe(observer: { snapshot(data: { labels: typeof expected[] }): void; update(event: unknown): void }) {
        update = observer.update;
        observer.snapshot({ labels: [expected] });
      },
    }),
  }) as unknown as Awaited<ReturnType<NonNullable<Parameters<typeof createLabelService>[0]>>>);
  const controller = new AbortController();
  await service.watch({
    signal: controller.signal,
    paseo: { hosts: { list: async () => ({ self: { serverId: "local" } }) } },
    push: async (data: unknown) => { events.push(data); },
  } as unknown as Parameters<typeof service.watch>[0]);
  const label = { name: "Ready", color: "sky" };
  update({ type: "workspace.label.update", payload: { kind: "upsert", previousName: "Review", label } });
  const recolored = { ...label, color: "blue" };
  update({ type: "workspace.label.update", payload: { kind: "upsert", label: recolored } });
  update({ type: "workspace.label.update", payload: { kind: "remove", name: "Ready" } });
  disconnect();
  update({ type: "workspace.label.update", payload: { kind: "upsert", label } });
  controller.abort();
  service.dispose();
  assert.equal(closes, 1);
  assert.deepEqual(events, [
    { hostId: "local", labels: [expected] },
    { hostId: "local", labels: [label], change: { kind: "rename", previousName: "Review", name: "Ready" } },
    { hostId: "local", labels: [recolored] },
    { hostId: "local", labels: [], change: { kind: "remove", name: "Ready" } },
    null,
  ]);
});
