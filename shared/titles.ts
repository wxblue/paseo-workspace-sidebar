import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const MAX_TITLE_LENGTH = 200;
export const MAX_GENERATED_LENGTH = 40;

const id = z.string().min(1).max(256);
const target = z.object({ kind: z.enum(["workspace", "agent"]), id });
const titleRequest = z.object({ hostId: id, target, expectedTitle: z.string().nullable() });
const errors = z.enum([
  "wrongHost", "unavailable", "changed", "busy", "empty", "noModel",
  "timeout", "generationFailed", "saveFailed", "invalidTitle",
]);
const failure = z.object({ ok: z.literal(false), error: errors });

export const suggestTitle = defineRpc({
  name: "title.suggest",
  input: titleRequest.extend({ sourceAgentId: id }),
  output: z.discriminatedUnion("ok", [
    z.object({ ok: z.literal(true), title: z.string().min(1).max(MAX_TITLE_LENGTH) }),
    failure,
  ]),
});

export const renameTitle = defineRpc({
  name: "title.rename",
  input: titleRequest.extend({ title: z.string().trim().max(MAX_TITLE_LENGTH).nullable() }),
  output: z.discriminatedUnion("ok", [z.object({ ok: z.literal(true) }), failure]),
});

export type TitleRequest = z.infer<typeof titleRequest>;
export type SuggestRequest = z.infer<typeof suggestTitle.input>;
export type RenameRequest = z.infer<typeof renameTitle.input>;
export type TitleFailure = z.infer<typeof failure>;
