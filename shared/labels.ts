import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

export const labelColors = ["violet", "sky", "emerald", "orange", "pink", "indigo", "teal", "red", "amber", "blue"] as const;
const color = z.enum(labelColors);
const label = z.object({ name: z.string().min(1), color });
const count = z.number().int().nonnegative();
const catalog = z.object({ hostId: z.string(), labels: z.array(label) });
// A snapshot alone cannot distinguish a rename from an unrelated add/remove.
const change = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("rename"), previousName: label.shape.name, name: label.shape.name }),
  z.object({ kind: z.literal("remove"), name: label.shape.name }),
]);
const catalogEvent = catalog.extend({ change: change.optional() });
export type LabelCatalog = z.infer<typeof catalog>;
export type LabelChange = z.infer<typeof change>;
export type LabelCatalogEvent = z.infer<typeof catalogEvent>;
export type NativeLabel = z.infer<typeof label>;

export function labelKey(name: string) {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

export const watchLabels = defineSubscription({
  name: "labels.watch",
  input: z.object({ attempt: z.number().int().nonnegative() }),
  event: catalogEvent.nullable(),
});

export const manageLabel = defineRpc({
  name: "labels.manage",
  input: z.object({
    hostId: z.string().min(1),
    expected: label,
    action: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("edit"), name: z.string().trim().min(1).max(256), color }),
      z.object({ kind: z.literal("inspect") }),
      z.object({ kind: z.literal("delete"), count }),
    ]),
  }),
  output: z.discriminatedUnion("ok", [
    z.object({ ok: z.literal(true), count }),
    z.object({ ok: z.literal(false), error: z.enum(["labelConflict", "labelChanged", "labelUnavailable"]) }),
  ]),
});
