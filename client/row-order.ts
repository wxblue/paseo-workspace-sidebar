import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const rowPreferences = defineSettings({
  id: "sidebar-row-order",
  scope: "device",
  version: 1,
  schema: z.object({ groups: z.record(z.string(), z.array(z.string())).default({}) }),
});

type Orders = Readonly<Record<string, readonly string[]>>;
export type Siblings = { id: string; keys: readonly string[]; custom: boolean };
export type Drop = { key: string; after: boolean };

// Only permute slots belonging to saved rows. New workspaces and sessions keep
// their original placement, including while a host is still populating the list.
function restore<T extends { key: string }>(items: T[], saved?: readonly string[]) {
  if (!saved?.length) return items;
  const live = new Map(items.map((item) => [item.key, item]));
  const known = new Set(saved.filter((key) => live.has(key)));
  const ordered = Array.from(known, (key) => live.get(key)!);
  let index = 0;
  return items.map((item) => known.has(item.key) ? ordered[index++] : item);
}

export function arrangeRows<T extends { key: string }>(
  groups: readonly { key: string; items: readonly T[] }[],
  pins: readonly T[],
  saved: Orders,
) {
  const pinned = new Set(pins.map((item) => item.key));
  const ordered = new Map<string, readonly T[]>();
  const siblings = new Map<string, Siblings>();
  for (const { key, items } of groups) {
    const children: T[] = [];
    for (const fixed of [true, false]) {
      // Paseo ref keys include entity kind and host. Never move across parents or pins.
      const id = JSON.stringify([key, fixed]);
      const rows = restore(items.filter((item) => pinned.has(item.key) === fixed), saved[id]);
      const group = { id, keys: rows.map((row) => row.key), custom: !!saved[id]?.length };
      for (const row of rows) {
        siblings.set(row.key, group);
        children.push(row);
      }
    }
    ordered.set(key, children);
  }
  return { ordered, siblings };
}

export function moveRow(keys: readonly string[], source: string, drop: Drop): string[] | null {
  const from = keys.indexOf(source);
  const to = keys.indexOf(drop.key);
  if (from < 0 || to < 0 || from === to) return null;
  const index = to + Number(drop.after) - Number(from < to);
  if (from === index) return null;
  const next = [...keys];
  next.splice(from, 1);
  next.splice(index, 0, source);
  return next;
}
