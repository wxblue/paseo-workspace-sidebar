import { useSettings, useTranslation } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import type { View } from "react-native";
import { messages } from "./messages";
import { moveRow, rowPreferences, type Drop, type Siblings } from "./row-order";
import { dragRow } from "./web";

export type MoveActions = {
  up?: () => void;
  down?: () => void;
  reset?: () => void;
};

export type RowDrag = {
  start?: (handle: View, pointerId: number) => void;
  dragging: boolean;
  marker?: "top" | "bottom";
};

const empty = {};

export function useRowOrder() {
  const settings = useSettings(rowPreferences);
  const { t } = useTranslation(messages);
  const toast = useToast();
  const lock = useRef(false);
  const dispose = useRef<(() => void) | undefined>(undefined);
  const [preview, setPreview] = useState<{ source: string; drop?: Drop } | null>(null);
  const saved = settings.status === "ready" ? settings.values.groups : empty;
  const enabled = settings.status === "ready" && !settings.saving;
  useEffect(() => () => dispose.current?.(), []);

  async function save(group: Siblings, next: string[] | null) {
    if (settings.status !== "ready" || settings.saving || lock.current) return;
    lock.current = true;
    try {
      const groups = { ...settings.values.groups };
      if (next) groups[group.id] = next;
      else delete groups[group.id];
      if (!await settings.save({ groups }, settings.revision)) {
        await settings.reload();
        toast.error(t("orderFailed"));
      }
    } catch {
      toast.error(t("orderFailed"));
    } finally {
      lock.current = false;
    }
  }

  function actions(key: string, group?: Siblings): MoveActions | undefined {
    if (!enabled || !group) return;
    const index = group.keys.indexOf(key);
    const step = (offset: number) => {
      const other = group.keys[index + offset];
      if (!other) return;
      return () => {
        const next = moveRow(group.keys, key, { key: other, after: offset > 0 });
        if (next) void save(group, next);
      };
    };
    return { up: step(-1), down: step(1), reset: group.custom ? () => void save(group, null) : undefined };
  }

  function drag(key: string, group?: Siblings): RowDrag {
    const marker = preview?.drop?.key === key ? (preview.drop.after ? "bottom" : "top") : undefined;
    function start(handle: View, pointerId: number) {
      if (!group || dispose.current) return;
      let drop: Drop | undefined;
      const from = group.keys.indexOf(key);
      setPreview({ source: key });
      dispose.current = dragRow(handle, pointerId, (target, fraction) => {
        const to = target ? group.keys.indexOf(target) : -1;
        // On the middle of a row, exchange positions even for adjacent rows.
        const after = fraction > 0.65 || (fraction >= 0.35 && from < to);
        const candidate = target && to >= 0 ? { key: target, after } : undefined;
        const next = candidate && moveRow(group.keys, key, candidate) ? candidate : undefined;
        if (drop?.key === next?.key && drop?.after === next?.after) return;
        drop = next;
        setPreview({ source: key, drop });
      }, (commit) => {
        dispose.current = undefined;
        setPreview(null);
        const next = commit && drop && moveRow(group.keys, key, drop);
        if (next) void save(group, next);
      });
    }
    return { start: enabled && group && group.keys.length > 1 ? start : undefined,
      dragging: preview?.source === key, marker };
  }
  return { saved, actions, drag };
}
