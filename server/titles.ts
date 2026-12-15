import { execCommand, type PluginHandlerContext } from "@getpaseo/plugin/server";
import type { RenameRequest, SuggestRequest, TitleFailure, TitleRequest } from "../shared/titles";
import { readConversation } from "./conversation";
import { generateTitle } from "./generation";

type Paseo = PluginHandlerContext["paseo"];

const SUGGEST_TIMEOUT_MS = 26_000; // Daemon plugin RPC deadline is 30 seconds.
const RENAME_TIMEOUT_MS = 8_000;
const failure = (error: TitleFailure["error"]): TitleFailure => ({ ok: false, error });

function operationSignal(lifetime: AbortSignal, duration: number) {
  const operation = new AbortController();
  const abort = () => operation.abort();
  lifetime.addEventListener("abort", abort, { once: true });
  if (lifetime.aborted) abort();
  const timer = setTimeout(abort, duration);
  return {
    signal: operation.signal,
    release() {
      clearTimeout(timer);
      lifetime.removeEventListener("abort", abort);
    },
  };
}

function untilAborted<Value>(task: Promise<Value>, signal: AbortSignal): Promise<Value> {
  let abort: () => void;
  return new Promise<Value>((resolve, reject) => {
    abort = () => reject(new Error("Title operation cancelled"));
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    void task.then(resolve, reject);
  }).finally(() => signal.removeEventListener("abort", abort));
}

async function readTarget(paseo: Paseo, input: TitleRequest) {
  if ((await paseo.hosts.list()).self.serverId !== input.hostId) return failure("wrongHost");
  const { kind, id } = input.target;
  if (kind === "workspace") {
    const workspace = await paseo.workspaces.ref(id).refresh();
    if (!workspace || workspace.id !== id || workspace.archivingAt) {
      return failure("unavailable");
    }
    if ((workspace.title ?? null) !== input.expectedTitle) return failure("changed");
    return { ok: true as const, title: workspace.title ?? null };
  }

  const agent = (await paseo.agents.ref(id).refresh())?.agent;
  if (!agent || agent.id !== id || agent.archivedAt || agent.background || !agent.workspaceId) {
    return failure("unavailable");
  }
  if ((agent.title ?? null) !== input.expectedTitle) return failure("changed");
  return { ok: true as const, title: agent.title ?? null };
}

export async function updateAgentTitle(id: string, title: string, signal: AbortSignal) {
  const home = process.env.PASEO_HOME;
  if (!home) throw new Error("Paseo daemon home is unavailable");
  const args = ["agent", "update", id, "--name=" + title, "--home", home, "--json"];
  await execCommand("paseo", args, { timeout: RENAME_TIMEOUT_MS, signal });
}

export function createTitleService(deps = { generateTitle, updateAgentTitle }) {
  const lifetime = new AbortController();
  const generating = new Set<string>();
  const saving = new Set<string>();

  async function suggest(paseo: Paseo, input: SuggestRequest) {
    const key = input.target.kind + ":" + input.target.id;
    if (generating.has(key)) return failure("busy");
    generating.add(key);
    const deadline = Date.now() + SUGGEST_TIMEOUT_MS;
    const { signal, release } = operationSignal(lifetime.signal, SUGGEST_TIMEOUT_MS);
    try {
      const target = await untilAborted(readTarget(paseo, input), signal);
      if (!target.ok) return target;
      if (input.target.kind === "agent" && input.target.id !== input.sourceAgentId) {
        return failure("unavailable");
      }
      const handle = paseo.agents.ref(input.sourceAgentId);
      const source = (await untilAborted(handle.refresh(), signal))?.agent;
      if (!source || source.id !== input.sourceAgentId || !source.workspaceId || source.archivedAt || source.background) {
        return failure("unavailable");
      }
      if (input.target.kind === "workspace" && source.workspaceId !== input.target.id) {
        return failure("unavailable");
      }
      const conversation = await untilAborted(readConversation(handle.timeline, signal), signal);
      if (!conversation.length) return failure("empty");
      const result = await untilAborted(deps.generateTitle(paseo, source, conversation, signal, deadline), signal);
      return "error" in result ? failure(result.error) : { ok: true as const, title: result.title };
    } catch {
      return failure(signal.aborted ? "timeout" : "generationFailed");
    } finally {
      release();
      generating.delete(key);
    }
  }

  async function rename(paseo: Paseo, input: RenameRequest) {
    const { id, kind } = input.target;
    const next = input.title?.trim() || null;
    if ((kind === "agent" && !next) || (next && /[\u0000-\u001f\u007f]/u.test(next))) {
      return failure("invalidTitle");
    }
    const key = kind + ":" + id;
    if (saving.has(key)) return failure("busy");
    saving.add(key);
    const { signal, release } = operationSignal(lifetime.signal, 12_000);
    try {
      const target = await untilAborted(readTarget(paseo, input), signal);
      if (!target.ok) return target;
      if (target.title === next) return { ok: true as const };
      if (signal.aborted) return failure("saveFailed");
      if (kind === "agent" && next) {
        await deps.updateAgentTitle(id, next, signal);
      } else {
        await paseo.workspaces.ref(id).setTitle(next);
      }
      return { ok: true as const };
    } catch {
      return failure("saveFailed");
    } finally {
      release();
      saving.delete(key);
    }
  }

  return { suggest, rename, dispose: () => lifetime.abort() };
}
