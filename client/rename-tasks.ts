import type { PluginClientContext } from "@getpaseo/plugin/client";
import { startAutoRename, titleKey, waitAutoRename, type TitleFailure } from "../shared/titles";
import type { MenuTarget } from "./menu";

export interface FailedRename {
  target: MenuTarget;
  sourceId?: string;
  error: TitleFailure["error"];
}

// One store per plugin installation. Rows, menus and the compact drawer can all unmount.
export function createRenameTasks(client: Pick<PluginClientContext, "rpc">) {
  const subscribers = new Set<() => void>();
  let state = { pending: new Set<string>(), failures: [] as FailedRename[] };
  let disposed = false;
  function update(next: typeof state) {
    if (disposed) return;
    state = next;
    for (const notify of subscribers) notify();
  }

  async function start(target: MenuTarget, sourceId?: string) {
    const ref = target.reference;
    const key = titleKey(ref.hostId, ref);
    if (disposed || ref.kind === "project" || state.pending.has(key)) return;
    update({ ...state, pending: new Set(state.pending).add(key) });
    let error: TitleFailure["error"] | undefined;
    try {
      if (!sourceId) {
        error = "empty";
        return;
      }
      const job = await client.rpc(startAutoRename, {
        hostId: ref.hostId, target: { kind: ref.kind, id: ref.id }, expectedTitle: target.title, sourceAgentId: sourceId,
      });
      if (!job.ok) {
        error = job.error;
        return;
      }
      while (!disposed) {
        const result = await client.rpc(waitAutoRename, { jobId: job.jobId });
        if ("pending" in result) continue;
        if (!result.ok) error = result.error;
        break;
      }
    } catch {
      error = "connection";
    } finally {
      const pending = new Set(state.pending);
      pending.delete(key);
      const failures = error ? [...state.failures, { target, sourceId, error }] : state.failures;
      update({ pending, failures });
    }
  }

  return {
    start,
    subscribe(notify: () => void) {
      subscribers.add(notify);
      return () => { subscribers.delete(notify); };
    },
    snapshot: () => state,
    dismiss(failure: FailedRename) {
      if (state.failures[0] === failure) update({ ...state, failures: state.failures.slice(1) });
    },
    dispose() {
      disposed = true;
      subscribers.clear();
    },
  };
}

export type RenameTasks = ReturnType<typeof createRenameTasks>;
