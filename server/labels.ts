import type { DaemonClientCore } from "@getpaseo/client/node/lean";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { PluginHandlerContext, PluginSubscriptionContext } from "@getpaseo/plugin/server";
import { createHash, randomUUID } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { z } from "zod";
import { labelKey, type LabelCatalogEvent, type manageLabel } from "../shared/labels";

type Request = RpcInput<typeof manageLabel>;
type Result = RpcOutput<typeof manageLabel>;
type Directory = Pick<DaemonClientCore, "listWorkspaceLabels" | "inspectWorkspaceLabelDelete" |
  "deleteWorkspaceLabel" | "updateWorkspaceLabel">;

// The plugin SDK only exposes assignments. Keep the native catalog connection
// server-side and accept neither a connection target nor credentials over RPC.
export function localEndpoint(lock: { listen?: unknown; serverId?: unknown }, hostId: string) {
  if (lock.serverId !== hostId || typeof lock.listen !== "string") return;
  const match = /^(?:tcp:\/\/)?(?:(127\.0\.0\.1|localhost|\[::1\]):)?(\d{1,5})$/.exec(lock.listen);
  if (!match || !Number(match[2]) || Number(match[2]) > 65535) return;
  return (match[1] === "[::1]" ? "[::1]" : "127.0.0.1") + ":" + match[2];
}

const instanceSchema = z.object({
  pid: z.number().int().positive(),
  startedAt: z.string().datetime({ offset: true }),
  serverId: z.string().min(1),
  listen: z.string().min(1),
  ownerEndpoint: z.string().min(1).optional(),
});

// Only use the dedicated endpoint recorded by this host's daemon. Never
// interpret an arbitrary connection URL or retry a failed IPC connection on TCP.
export async function validateOwnerEndpoint(home: string, endpoint: string) {
  if (process.platform === "win32") {
    return /^\\\\\.\\pipe\\paseo-owner-[a-f0-9]{32}$/.test(endpoint);
  }
  const uid = process.getuid?.();
  if (uid === undefined || !isAbsolute(endpoint)) return false;
  const xdg = process.env.XDG_RUNTIME_DIR?.trim();
  const directory = xdg && isAbsolute(xdg) ? join(xdg, "paseo") : join(tmpdir(), "paseo-" + uid);
  const name = "owner-" + createHash("sha256").update(resolve(home)).digest("hex").slice(0, 16) + ".sock";
  const preferred = join(directory, name);
  const expected = Buffer.byteLength(preferred) <= 103 ? preferred : join("/tmp", "paseo-" + uid, name);
  if (endpoint !== expected || Buffer.byteLength(endpoint) > 103) return false;
  const [dir, socket] = await Promise.all([lstat(dirname(endpoint)), lstat(endpoint)]);
  return dir.isDirectory() && dir.uid === uid && (dir.mode & 0o077) === 0
    && socket.isSocket() && socket.uid === uid && (socket.mode & 0o077) === 0;
}

async function readInstance(home: string) {
  return instanceSchema.parse(JSON.parse(await readFile(join(home, "paseo.pid"), "utf8")));
}

type CreateClient = typeof import("@getpaseo/client/node/lean").createLeanHostClient;
type CreateIpcClient = typeof import("paseo-ipc-client/node/lean").createLeanHostClient;
type LabelClient = DaemonClientCore | ReturnType<CreateIpcClient>;

export async function connectLabelClient(home: string, hostId: string, createClient: CreateClient, createIpc?: CreateIpcClient) {
  const instance = await readInstance(home);
  if (instance.serverId !== hostId) throw Error("Wrong host");
  const ipc = instance.ownerEndpoint;
  const endpoint = ipc ?? localEndpoint(instance, hostId);
  if (!endpoint || (ipc && !await validateOwnerEndpoint(home, ipc))) throw Error("No local endpoint");
  async function verifyInstance() {
    const current = await readInstance(home);
    if (current.pid !== instance.pid || current.startedAt !== instance.startedAt ||
        current.listen !== instance.listen || current.serverId !== instance.serverId || current.ownerEndpoint !== ipc) {
      throw Error("Daemon instance changed");
    }
  }
  const options = {
    clientId: "workspace-sidebar-" + randomUUID(), clientType: "cli" as const,
    connectTimeoutMs: 4000, reconnect: { enabled: false },
  };
  let client: LabelClient;
  if (ipc) {
    const open = createIpc ?? (await import("paseo-ipc-client/node/lean")).createLeanHostClient;
    await verifyInstance();
    client = open(ipc, options);
  } else {
    client = createClient(endpoint, {
      ...options,
      localCredential: async () => {
        const token = (await readFile(join(home, "local-credential"), "utf8")).trim();
        // Match Paseo's local credential format. Never include the input in an error.
        if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw Error("Invalid local credential");
        await verifyInstance();
        return token;
      },
    });
  }
  try {
    await client.connect();
    await verifyInstance();
    const info = client.getLastServerInfoMessage();
    if (info?.serverId !== hostId || !info.features?.workspaceLabels) throw Error("Unavailable");
    return client;
  } catch {
    await client.close().catch(() => {});
    throw Error("Local label catalog unavailable");
  }
}

async function connect(hostId: string) {
  const home = process.env.PASEO_HOME;
  if (!home) throw Error("Missing host home");
  const { createLeanHostClient } = await import("@getpaseo/client/node/lean");
  return connectLabelClient(home, hostId, createLeanHostClient);
}

export async function applyLabel(client: Directory, { expected, action }: Request): Promise<Result> {
  const { labels } = await client.listWorkspaceLabels();
  const current = labels.find((item) => item.name === expected.name);
  if (!current || current.color !== expected.color) return { ok: false, error: "labelChanged" };
  const name = current.name;
  if (action.kind === "edit") {
    const newName = action.name.trim().replace(/\s+/g, " ");
    if (labels.some((item) => item !== current && labelKey(item.name) === labelKey(newName))) {
      return { ok: false, error: "labelConflict" };
    }
    const result = await client.updateWorkspaceLabel({ name, newName, color: action.color });
    return { ok: true, count: result.affectedWorkspaceCount };
  }
  const { affectedWorkspaceCount: count } = await client.inspectWorkspaceLabelDelete({ name });
  if (action.kind === "inspect") return { ok: true, count };
  if (count !== action.count) return { ok: false, error: "labelChanged" };
  const result = await client.deleteWorkspaceLabel({ name });
  return { ok: true, count: result.affectedWorkspaceCount };
}

export function createLabelService(open = connect) {
  let editing = false;
  let disposed = false;
  const clients = new Set<LabelClient>();
  function release(client: LabelClient) {
    if (clients.delete(client)) return client.close().catch(() => {});
  }
  async function manage(input: Request, { paseo }: PluginHandlerContext): Promise<Result> {
    const unavailable = { ok: false, error: "labelUnavailable" } as const;
    if (disposed || editing) return unavailable;
    editing = true;
    let client;
    try {
      if ((await paseo.hosts.list()).self.serverId !== input.hostId || disposed) return unavailable;
      client = await open(input.hostId);
      clients.add(client);
      if (disposed) return unavailable;
      return await applyLabel(client, input);
    } catch {
      return unavailable;
    } finally {
      editing = false;
      if (client) await release(client);
    }
  }
  async function watch({ paseo, signal, push }: PluginSubscriptionContext<LabelCatalogEvent | null>) {
    let client: LabelClient | undefined;
    function close() {
      signal.removeEventListener("abort", close);
      if (client) void release(client);
    }
    try {
      if (disposed || signal.aborted) return;
      const { serverId: hostId } = (await paseo.hosts.list()).self;
      if (disposed || signal.aborted) return;
      client = await open(hostId);
      clients.add(client);
      if (disposed || signal.aborted) return close();
      signal.addEventListener("abort", close, { once: true });
      const stream = client.observeWorkspaceLabels({ signal });
      const emit = (data: LabelCatalogEvent | null) => {
        if (!disposed && !signal.aborted && client && clients.has(client)) void push(data).catch(close);
      };
      function unavailable() {
        emit(null);
        close();
      }
      client.subscribeConnectionStatus(({ status }) => {
        if (status === "disconnected") unavailable();
      });
      let labels: LabelCatalogEvent["labels"] = [];
      stream.subscribe({
        snapshot(snapshot) {
          labels = snapshot.labels;
          emit({ hostId, labels });
        },
        update(message) {
          if (message.type !== "workspace.label.update") return;
          const change = message.payload;
          const old = change.kind === "remove" ? change.name : change.previousName ?? change.label.name;
          labels = labels.filter((item) => labelKey(item.name) !== labelKey(old));
          if (change.kind === "remove") {
            emit({ hostId, labels, change: { kind: "remove", name: change.name } });
            return;
          }
          labels.push(change.label);
          if (labelKey(old) !== labelKey(change.label.name)) {
            emit({ hostId, labels, change: { kind: "rename", previousName: old, name: change.label.name } });
          } else {
            emit({ hostId, labels });
          }
        },
        error: unavailable,
      });
      await stream.ready;
    } catch {
      if (client && !clients.has(client)) return;
      close();
      if (!disposed && !signal.aborted) await push(null).catch(() => {});
    }
  }
  return { manage, watch, dispose() {
    disposed = true;
    for (const client of clients) void release(client);
  } };
}
