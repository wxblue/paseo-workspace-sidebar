import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const removeProject = defineRpc({
  name: "project.remove",
  input: z.object({
    hostId: z.string().min(1),
    projectId: z.string().min(1).regex(/^[^-]/),
    rootPath: z.string().min(1),
    workspaceIds: z.array(z.string().min(1)),
    agentIds: z.array(z.string().min(1)),
  }),
  output: z.discriminatedUnion("ok", [
    z.object({ ok: z.literal(true) }),
    z.object({ ok: z.literal(false), error: z.enum(["wrongHost", "projectChanged", "removeFailed", "removingProject"]) }),
  ]),
});

export function sameMembers(expected: readonly string[], actual: readonly string[]) {
  const remaining = new Set(expected);
  return expected.length === actual.length && actual.every((id) => remaining.delete(id));
}
