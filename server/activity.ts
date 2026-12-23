import type { PluginServerContext } from "@getpaseo/plugin/server";
import { completedTurns, recordEnd } from "../shared/activity";

// Keep only the most recent successful end per session. A new sidebar gets
// a snapshot, including turns completed while the UI was disconnected.
export function registerActivity(server: PluginServerContext) {
  const ends = new Map<string, string>();
  const listeners = new Set<(entry: [string, string]) => void>();
  let disposed = false;
  const removeHook = server.addHook("agent.turn.after", async ({ agent, outcome }) => {
    if (disposed || agent.background || outcome.kind !== "completed") return;
    const at = new Date().toISOString();
    recordEnd(ends, agent.id, at);
    for (const notify of listeners) notify([agent.id, at]);
  });
  server.handle(completedTurns, (_, { paseo, signal, push }) => {
    void paseo.hosts.list().then(({ self }) => {
      if (disposed || signal.aborted) return;
      const send = (entries: [string, string][]) => {
        void push({ hostId: self.serverId, entries }).catch(close);
      };
      const notify = (entry: [string, string]) => send([entry]);
      function close() { listeners.delete(notify); }
      signal.addEventListener("abort", close, { once: true });
      listeners.add(notify);
      send([...ends]);
    }).catch(() => { /* The client can still sort by prompt time. */ });
  });
  return () => { disposed = true; removeHook(); listeners.clear(); ends.clear(); };
}
