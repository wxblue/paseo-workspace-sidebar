import { defineSettings } from "@getpaseo/plugin";
import { useSettings, useTranslation } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { messages } from "./messages";

const schema = z.object({
  closed: z.array(z.string()).default([]),
  opened: z.array(z.string()).default([]),
  git: z.boolean().optional(),
  active: z.string().optional(),
});
const layoutPreferences = defineSettings({ id: "tree-layout", scope: "device", version: 1, schema });
type Edit = { keys: string[]; group: "closed" | "opened"; include: boolean } | { git: boolean } | { active: string };
const initial = schema.parse({});

export function useExpansion(compact: boolean) {
  const settings = useSettings(layoutPreferences);
  const toast = useToast();
  const { t } = useTranslation(messages);
  const [edits, setEdits] = useState<Edit[]>([]);
  const [retry, setRetry] = useState(false);
  const busy = useRef(false);
  const saved = settings.status === "ready" ? settings.values : initial;
  const state = useMemo(() => {
    const closed = new Set(saved.closed), opened = new Set(saved.opened);
    let git = saved.git;
    let active = saved.active ?? "";
    for (const edit of edits) {
      if ("git" in edit) { git = edit.git; continue; }
      if ("active" in edit) { active = edit.active; continue; }
      const target = edit.group === "closed" ? closed : opened;
      for (const key of edit.keys) {
        if (edit.include) target.add(key);
        else target.delete(key);
      }
    }
    return { closed, opened, git, active };
  }, [saved, edits]);

  // Queue rapid clicks and replay only the changed keys on a revision conflict.
  useEffect(() => {
    if (!edits.length || settings.status !== "ready" || settings.saving || busy.current) return;
    busy.current = true;
    void (async () => {
      const ok = await settings.save({ closed: [...state.closed], opened: [...state.opened], active: state.active,
        ...(state.git === undefined ? {} : { git: state.git }) }, settings.revision);
      if (!ok) await settings.reload();
      busy.current = false;
      if (ok || retry) {
        setEdits(queue => queue.slice(edits.length));
        if (!ok) toast.error(t("layoutSaveFailed"));
      }
      setRetry(!ok && !retry);
    })();
  }, [settings, edits, state, retry, toast, t]);
  return {
    ...state, showGit: state.git ?? !compact, ready: settings.status !== "loading", savedActive: saved.active,
    change: (...changes: Edit[]) => setEdits(queue => [...queue, ...changes]),
  };
}
