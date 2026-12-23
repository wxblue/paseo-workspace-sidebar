import { defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

export const completedTurns = defineSubscription({
  name: "activity.completed",
  input: z.object({}),
  event: z.object({
    hostId: z.string(),
    entries: z.array(z.tuple([z.string(), z.string()])),
  }),
});

export const historyLimit = 1024;

export function recordEnd(times: Map<string, string>, key: string, at: string) {
  if ((times.get(key) ?? "") >= at) return;
  times.delete(key);
  times.set(key, at);
  if (times.size > historyLimit) times.delete(times.keys().next().value!);
}
