import type { PluginServerContext } from "@getpaseo/plugin/server";
import { activeRenames, renameTitle, startAutoRename, waitAutoRename } from "./shared/titles";
import { createTitleService } from "./server/titles";
import { removeRegisteredProject } from "./server/projects";
import { removeProject } from "./shared/projects";
import { createLabelService } from "./server/labels";
import { manageLabel, watchLabels } from "./shared/labels";
import { registerActivity } from "./server/activity";

export default function contribute(server: PluginServerContext) {
  const titles = createTitleService();
  const labels = createLabelService();
  const removeActivity = registerActivity(server);
  server.handle(manageLabel, labels.manage);
  // Resolving an async subscription handler closes it. Keep the observer
  // alive until Paseo cancels this subscriber's signal.
  server.handle(watchLabels, (_, context) => { void labels.watch(context); });
  server.handle(removeProject, removeRegisteredProject);
  server.handle(startAutoRename, (input, { paseo }) => titles.start(paseo, input));
  server.handle(waitAutoRename, ({ jobId }) => titles.wait(jobId));
  server.handle(activeRenames, (_, { signal, push }) => titles.watch(signal, push));
  server.handle(renameTitle, (input, { paseo }) => titles.rename(paseo, input));
  return () => { removeActivity(); labels.dispose(); titles.dispose(); };
}
