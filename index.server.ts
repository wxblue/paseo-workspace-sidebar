import type { PluginServerContext } from "@getpaseo/plugin/server";
import { renameTitle, suggestTitle } from "./shared/titles";
import { createTitleService } from "./server/titles";

export default function contribute(server: PluginServerContext) {
  const titles = createTitleService();
  server.handle(suggestTitle, (input, { paseo }) => titles.suggest(paseo, input));
  server.handle(renameTitle, (input, { paseo }) => titles.rename(paseo, input));
  return titles.dispose;
}
