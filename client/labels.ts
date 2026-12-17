import { labelKey, type LabelChange, type NativeLabel } from "../shared/labels";
export { labelKey };

export const nativeHues: Record<NativeLabel["color"], number> = {
  violet: 263, sky: 199, emerald: 160, orange: 25, pink: 330,
  indigo: 239, teal: 174, red: 0, amber: 38, blue: 217,
};

export function changedFilter(selected: readonly string[], name: string, replacement: string | undefined, keep: boolean) {
  const key = labelKey(name);
  if (!selected.includes(key)) return selected;
  if (keep && (!replacement || selected.includes(labelKey(replacement)))) return selected;
  const next = new Set(selected);
  if (!keep) next.delete(key);
  if (replacement) next.add(labelKey(replacement));
  return [...next];
}

export type HostLabelChange = { hostId: string; change: LabelChange };

export function migrateFilters(selected: readonly string[], changes: readonly HostLabelChange[],
  groups: readonly { key: string; items: readonly { hostId: string }[] }[]) {
  for (const { hostId, change } of changes) {
    const old = labelKey(change.kind === "rename" ? change.previousName : change.name);
    if (!selected.includes(old)) continue;
    const keep = groups.some((group) => labelKey(group.key) === old && group.items.some((ref) => ref.hostId !== hostId));
    selected = changedFilter(selected, old, change.kind === "rename" ? change.name : undefined, keep);
  }
  return selected;
}

// Keep one display name for each key, even when hosts use different capitalization.
export function labelChoices(names: readonly string[]) {
  const choices = new Map<string, string>();
  for (const name of names) {
    const key = labelKey(name);
    if (key && !choices.has(key)) choices.set(key, name.trim().replace(/\s+/g, " "));
  }
  return Array.from(choices, ([key, name]) => ({ key, name })).sort((a, b) => a.name.localeCompare(b.name));
}

// Stable fallback when a host only exposes workspace snapshots.
export function labelHue(name: string) {
  let hash = 0;
  for (const char of labelKey(name)) hash = (Math.imul(hash, 31) + char.codePointAt(0)!) >>> 0;
  const hues = [210, 165, 260, 32, 190, 235, 135, 290, 48, 185];
  return hues[hash % hues.length];
}
