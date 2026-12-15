import { randomUUID } from "node:crypto";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { negotiateProviderCapabilities, type ProviderEvent } from "@getpaseo/plugin/server/provider";

const models = [{ id: "demo", label: "Demo" }];
const modes = [{ id: "default", label: "Default" }];

function reply(text: string) {
  const lastLine = text.split("\n").at(-1) ?? "";
  if (!lastLine.startsWith('{"userMessages":')) return "Done";
  const { userMessages } = JSON.parse(lastLine) as { userMessages: string[] };
  const request = userMessages.at(-1) ?? "";
  if (request.includes("重试")) return JSON.stringify({ title: "支付重试" });
  if (request.includes("retry")) return JSON.stringify({ title: "Payment retries" });
  return JSON.stringify({ title: "Checkout tests" });
}

// A local provider for the browser tests. Both chat and metadata requests end here.
export default function contribute(server: PluginServerContext) {
  server.registerProvider({
    id: "sidebar-test-provider",
    label: "Demo",
    async connect(request) {
      const capabilities = negotiateProviderCapabilities(request.capabilities, [
        "prompt.message", "prompt.output_schema", "permission.tool_policy", "session.archive",
      ]);
      const listeners = new Set<(event: ProviderEvent) => void>();
      function emit(event: ProviderEvent) {
        for (const listener of listeners) listener(event);
      }
      return {
        version: 1,
        capabilities,
        onEvent(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        async close() {
          listeners.clear();
        },
        async send(input) {
          switch (input.type) {
            case "catalog":
              emit({ type: "catalog", requestId: input.requestId,
                catalog: { models, modes, defaultModel: "demo", defaultMode: "default" } });
              break;
            case "session.open": {
              const { sessionId, requestId, config } = input;
              emit({ type: "session.opened", sessionId, requestId, capabilities, restoration: "core",
                title: config.title, cwd: config.cwd });
              emit({ type: "session.config", sessionId,
                config: { model: "demo", mode: "default", models, modes, thinkingOptions: [] } });
              emit({ type: "session.ready", sessionId, requestId });
              break;
            }
            case "session.prompt": {
              const { sessionId, prompt } = input;
              if (prompt.input.type !== "message") throw new Error("Expected a message");
              const text = prompt.input.content.filter((part) => part.type === "text").map((part) => part.text).join("\n");
              const turnId = randomUUID();
              const clientMessageId = prompt.clientMessageId;
              emit({ type: "timeline.item", sessionId, item: { type: "user_message", id: randomUUID(), text, clientMessageId } });
              emit({ type: "session.prompt_result", sessionId, clientMessageId, result: { type: "turn", turnId } });
              emit({ type: "session.turn", sessionId, turnId, state: "started" });
              emit({ type: "timeline.item", sessionId, item: { type: "assistant_message", id: randomUUID(), text: reply(text) } });
              emit({ type: "session.turn", sessionId, turnId, state: "completed" });
              break;
            }
            case "session.archive":
            case "session.interrupt":
              emit({ type: "request.completed", requestId: input.requestId });
              break;
            case "session.close":
              emit({ type: "session.closed", sessionId: input.sessionId });
              break;
          }
        },
      };
    },
  });
  return () => {};
}
