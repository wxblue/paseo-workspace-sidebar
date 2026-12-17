import type { PluginPaseoApi, WorkspaceRef } from "@getpaseo/plugin/client";
import { isWorking } from "./status";

export interface Selection {
  anchor: string;
  refs: ReadonlyMap<string, WorkspaceRef>;
}

export function selectWorkspace(current: Selection | null, ref: WorkspaceRef, range: boolean,
  visible: readonly WorkspaceRef[]): Selection {
  const refs = new Map(current?.refs);
  if (range && current) {
    const start = visible.findIndex((row) => row.key === current.anchor);
    const end = visible.findIndex((row) => row.key === ref.key);
    if (start >= 0 && end >= 0) {
      for (const row of visible.slice(Math.min(start, end), Math.max(start, end) + 1)) refs.set(row.key, row);
      return { anchor: current.anchor, refs };
    }
  }
  if (!range && refs.has(ref.key)) refs.delete(ref.key);
  else refs.set(ref.key, ref);
  return { anchor: ref.key, refs };
}

export type ArchiveFailure = "offline" | "unavailable" | "busyWorkspace" | "archiveError";

export async function archiveSelected(
  selection: Selection,
  workspaces: PluginPaseoApi["workspaces"],
  blocked: (ref: WorkspaceRef) => ArchiveFailure | undefined,
) {
  const errors = new Map<string, ArchiveFailure>();
  const remaining = new Map(selection.refs);
  for (const [key, ref] of selection.refs) {
    const reason = blocked(ref);
    if (reason) {
      errors.set(key, reason);
      continue;
    }
    try {
      const handle = workspaces.ref(ref);
      const fresh = await handle.refresh();
      // The host may disconnect or a session may start while the request is in flight.
      const changed = blocked(ref);
      if (changed) errors.set(key, changed);
      else if (!fresh || fresh.id !== ref.id || fresh.archivingAt || fresh.background) errors.set(key, "unavailable");
      else if (isWorking(fresh.status)) errors.set(key, "busyWorkspace");
      else {
        const result = await handle.archive();
        if (result.error || result.workspaceId !== ref.id) errors.set(key, "archiveError");
        else remaining.delete(key);
      }
    } catch {
      errors.set(key, blocked(ref) ?? "archiveError");
    }
  }
  return { errors, remaining };
}
