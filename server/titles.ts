import { execCommand, type PluginHandlerContext } from "@getpaseo/plugin/server";
import { randomUUID } from "node:crypto";
import { titleKey, type RenameRequest, type SuggestRequest, type TitleFailure, type TitleRequest } from "../shared/titles";
import { readConversation } from "./conversation";
import { generateTitle } from "./generation";

type Paseo = PluginHandlerContext["paseo"];

const SUGGEST_TIMEOUT_MS = 26_000;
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
  type Lock = { mode: "manual" | "ai"; write?: Promise<unknown> };
  const locks = new Map<string, Lock>();
  type Result = TitleFailure | { ok: true };
  const jobs = new Map<string, Promise<Result>>();
  const listeners = new Set<(keys: string[]) => Promise<void>>();
  const expiry = new Set<ReturnType<typeof setTimeout>>();

  function publish() {
    const keys = Array.from(locks.keys()).filter((key) => locks.get(key)?.mode === "ai");
    for (const listener of listeners) void listener(keys).catch(() => listeners.delete(listener));
  }

  function releaseLock(key: string, lock: Lock) {
    function unlock() {
      locks.delete(key);
      if (lock.mode === "ai") publish();
    }
    // A timeout stops the caller waiting. The SDK write may still reach the
    // daemon, so retain ownership until that same write resolves or rejects.
    if (lock.write) void lock.write.then(unlock, unlock);
    else unlock();
  }

  function watch(signal: AbortSignal, push: (keys: string[]) => Promise<void>) {
    listeners.add(push);
    signal.addEventListener("abort", () => listeners.delete(push), { once: true });
    publish();
  }

  async function suggest(paseo: Paseo, input: SuggestRequest) {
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
    }
  }

  async function save(paseo: Paseo, input: RenameRequest, lock: Lock) {
    const { id, kind } = input.target;
    const next = input.title?.trim() || null;
    if ((kind === "agent" && !next) || (next && /[\u0000-\u001f\u007f]/u.test(next))) {
      return failure("invalidTitle");
    }
    const { signal, release } = operationSignal(lifetime.signal, 12_000);
    try {
      const target = await untilAborted(readTarget(paseo, input), signal);
      if (!target.ok) return target;
      if (target.title === next) return { ok: true as const };
      if (signal.aborted) return failure("saveFailed");
      lock.write = kind === "agent" && next
        ? deps.updateAgentTitle(id, next, signal)
        : paseo.workspaces.ref(id).setTitle(next);
      await untilAborted(lock.write, signal);
      return { ok: true as const };
    } catch {
      return failure(signal.aborted && lock.write ? "connection" : "saveFailed");
    } finally {
      release();
    }
  }

  async function rename(paseo: Paseo, input: RenameRequest) {
    const key = titleKey(input.hostId, input.target);
    if (locks.has(key)) return failure("busy");
    const lock: Lock = { mode: "manual" };
    locks.set(key, lock);
    try {
      return await save(paseo, input, lock);
    } finally {
      releaseLock(key, lock);
    }
  }

  function start(paseo: Paseo, input: SuggestRequest) {
    const key = titleKey(input.hostId, input.target);
    if (locks.has(key)) return failure("busy");
    const lock: Lock = { mode: "ai" };
    locks.set(key, lock);
    const jobId = randomUUID();
    const job = suggest(paseo, input).then(async (result) => {
      if (!result.ok) return result;
      return save(paseo, { ...input, title: result.title }, lock);
    }).finally(() => {
      releaseLock(key, lock);
      if (!jobs.has(jobId)) return;
      const timer = setTimeout(() => {
        jobs.delete(jobId);
        expiry.delete(timer);
      }, 60_000);
      timer.unref();
      expiry.add(timer);
    });
    jobs.set(jobId, job);
    publish();
    return { ok: true as const, jobId };
  }

  async function wait(jobId: string) {
    const job = jobs.get(jobId);
    if (!job) return failure("unavailable");
    // Generation and saving together can outlast the daemon's 30-second RPC deadline.
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([job, new Promise<{ pending: true }>((resolve) => {
        timer = setTimeout(() => resolve({ pending: true }), 20_000);
      })]);
    } finally {
      clearTimeout(timer);
    }
  }

  function dispose() {
    lifetime.abort();
    listeners.clear();
    jobs.clear();
    for (const timer of expiry) clearTimeout(timer);
    expiry.clear();
  }

  return { start, wait, watch, rename, dispose };
}
