import type { PluginClientContext, PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Sidebar } from "./client/sidebar";
import { createRenameTasks } from "./client/rename-tasks";
import { SidebarDetails, SIDEBAR_ID, type SidebarController } from "./client/details";
import { messages } from "./client/messages";

export default function contribute(client: PluginClientContext) {
  const tasks = createRenameTasks(client);
  const removeView = client.addSidebarView({
    id: SIDEBAR_ID,
    title: messages.message("sidebar"),
    Component: (props) => <Sidebar {...props} tasks={tasks} />,
  });
  // Paseo 0.20 supports settings screens but has no sidebar selection API.
  const { sidebarView } = client as PluginClientContext & { sidebarView?: SidebarController };
  const removeDetails = client.addSettingsScreen({
    id: "guide",
    title: messages.message("guide"),
    icon: "PanelsTopLeft",
    Component: (props: PluginSurfaceProps) => <SidebarDetails {...props} controller={sidebarView} />,
  });
  return () => {
    removeDetails();
    removeView();
    tasks.dispose();
  };
}
