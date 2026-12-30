import { getPaseoClient, useAgents, usePaseo, useSubscription, type PluginHostSummary } from "@getpaseo/plugin/client";
import { useEffect, useRef, useState } from "react";
import { completedTurns, recordEnd } from "../shared/activity";
import { activityKey } from "./project-sort";
import { createSessionPrompts } from "./session-prompts";

// The sidebar snapshot has a workspace-wide prompt time. Borrow each online
// host's API for session timestamps only while session recency is selected.
export function useSessionPrompts(enabled: boolean, hosts: readonly PluginHostSummary[]) {
  const [prompts, setPrompts] = useState(new Map<string, string>());
  const [sources] = useState(() => createSessionPrompts(getPaseoClient, setPrompts));
  useEffect(() => {
    sources.sync(new Set(enabled ? hosts.filter(h => h.status === "online").map(h => h.serverId) : []));
  }, [enabled, hosts, sources]);
  useEffect(() => () => sources.dispose(), [sources]);
  return prompts;
}

export function useCompletedTurns(enabled: boolean) {
  const paseo = usePaseo();
  const [local, setLocal] = useState<string>();
  const [ends, setEnds] = useState(new Map<string, string>());
  const stream = useSubscription(completedTurns, {}, ({ hostId, entries }) => {
    setLocal(hostId);
    setEnds((previous) => {
      const next = new Map(previous);
      for (const [id, at] of entries) recordEnd(next, activityKey(hostId, id), at);
      return next;
    });
  });

  // A different host need not have this plugin installed. Observe only its
  // running sessions, without fetching history or retaining message content.
  const primary = stream.status === "live" ? local : undefined;
  const running = useAgents({
    where: (a) => enabled && !a.background && a.hostId !== primary && a.status === "running",
  });
  const observers = useRef(new Map<string, { stop(): void; timer?: ReturnType<typeof setTimeout> }>());
  useEffect(() => {
    const active = new Set(running.map((agent) => agent.key));
    const live = observers.current;
    for (const [key, observer] of live) {
      if (active.has(key)) {
        clearTimeout(observer.timer);
        observer.timer = undefined;
      } else if (!observer.timer) {
        // Idle can arrive just before the terminal event on a separate stream.
        observer.timer = setTimeout(observer.stop, 1000);
      }
    }
    for (const agent of running) {
      if (live.has(agent.key)) continue;
      try {
        const unsubscribe = paseo.agents.ref(agent).timeline.subscribe((message) => {
          if (message.event.type !== "turn_completed" || !("timestamp" in message)) return;
          const at = message.timestamp;
          setEnds((previous) => {
            const next = new Map(previous);
            recordEnd(next, activityKey(agent.hostId, agent.id), at);
            return next;
          });
        });
        const stop = () => {
          const entry = live.get(agent.key);
          if (entry?.stop !== stop) return;
          clearTimeout(entry.timer);
          live.delete(agent.key);
          unsubscribe();
        };
        live.set(agent.key, { stop });
        void unsubscribe.ready.catch(stop);
      } catch { /* Disconnected hosts retain their prompt ordering. */ }
    }
  }, [paseo, running]);
  useEffect(() => () => {
    for (const { stop } of observers.current.values()) stop();
  }, []);
  return ends;
}
