import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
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
      let firstCheckoutRename = true;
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
              const isRename = text.includes('{"userMessages":');
              const complete = () => {
                const fail = isRename && firstCheckoutRename && text.includes("Test checkout");
                if (fail) firstCheckoutRename = false;
                emit({ type: "timeline.item", sessionId, item: { type: "assistant_message", id: randomUUID(), text: fail ? "{}" : reply(text) } });
                emit({ type: "session.turn", sessionId, turnId, state: "completed" });
              };
              if (text === "Hold until canceled") break;
              const sortTurn = /^Hold sort (docs|shop)$/.exec(text);
              if (sortTurn && process.env.PASEO_HOME) {
                const marker = join(process.env.PASEO_HOME, "sort-" + sortTurn[1]);
                void waitForRelease(marker + "-partial").then(async () => {
                  emit({ type: "timeline.item", sessionId, item: { type: "assistant_message", id: randomUUID(), text: "Still working" } });
                  await waitForRelease(marker + "-finish");
                  complete();
                });
              } else if ((text === "Hold archive test" || isRename) && process.env.PASEO_HOME) {
                // Accept the prompt now so the daemon can report the running turn.
                const release = join(process.env.PASEO_HOME, isRename ? "finish-rename-test" : "finish-archive-test");
                void waitForRelease(release).then(complete);
              } else {
                complete();
              }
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

async function waitForRelease(path: string) {
  const deadline = Date.now() + 45000;
  while (!existsSync(path) && Date.now() < deadline) await delay(100);
}
