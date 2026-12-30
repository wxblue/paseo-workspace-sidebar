import type { getPaseoClient } from "@getpaseo/plugin/client";
import { activityKey } from "./project-sort";

// Each host owns its observer and cursor. An unrelated reconnect must not
// temporarily drop prompt timestamps or restart pagination on a healthy host.
export function createSessionPrompts(clientFor: typeof getPaseoClient, publish: (times: Map<string, string>) => void) {
  const sources = new Map<string, { times: Map<string, string>; stop(): void }>();
  function emit() {
    const times = new Map<string, string>();
    for (const source of sources.values()) {
      for (const [key, timestamp] of source.times) times.set(key, timestamp);
    }
    publish(times);
  }
  function start(hostId: string) {
    const times = new Map<string, string>();
    const lifetime = new AbortController();
    const { signal } = lifetime;
    let release: (() => void) | undefined;
    sources.set(hostId, { times, stop() { lifetime.abort(); release?.(); } });
    function accept(entries: readonly { agent: { id: string; lastUserMessageAt: string | null } }[]) {
      if (signal.aborted) return;
      let changed = false;
      for (const { agent } of entries) {
        const key = activityKey(hostId, agent.id);
        if (agent.lastUserMessageAt && agent.lastUserMessageAt > (times.get(key) ?? "")) {
          times.set(key, agent.lastUserMessageAt);
          changed = true;
        }
      }
      if (changed) emit();
    }
    async function observe() {
      const api = clientFor(hostId);
      const first = await api.agents.list({ subscribe: {}, page: { limit: 200 }, signal });
      const close = () => { void first.subscription.release().catch(() => {}); };
      if (signal.aborted) return close();
      release = close;
      const unsubscribe = first.subscription.subscribe({
        snapshot: page => accept(page.entries),
        update: message => {
          if (message.type === "agent_update" && message.payload.kind === "upsert") accept([message.payload]);
        },
      });
      release = () => { unsubscribe(); close(); };
      accept(first.entries);
      let cursor = first.pageInfo.nextCursor;
      while (!signal.aborted && cursor) {
        const page = await api.agents.list({ page: { limit: 200, cursor }, signal });
        accept(page.entries);
        if (page.pageInfo.nextCursor === cursor) break;
        cursor = page.pageInfo.nextCursor;
      }
    }
    void observe().catch(() => { /* Fall back to confirmed replies and creation time. */ });
  }
  return {
    sync(ids: ReadonlySet<string>) {
      let changed = false;
      for (const [id, source] of sources) {
        if (ids.has(id)) continue;
        sources.delete(id);
        source.stop();
        if (source.times.size) changed = true;
      }
      if (changed) emit();
      for (const id of ids) if (!sources.has(id)) start(id);
    },
    dispose() {
      for (const source of sources.values()) source.stop();
      sources.clear();
    },
  };
}
