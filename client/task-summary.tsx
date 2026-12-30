import { useAgent, useTranslation, useWorkspace, type AgentRef, type PluginHostSummary, type PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { ProviderIcon } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { messages } from "./messages";
import { Popover } from "./popover";
import type { Task } from "./status";
import { fontSize } from "./theme";
import { workspaceLabel } from "./tree";

type Theme = PluginSidebarViewProps["theme"];
const categories = ["needs_input", "failed", "attention", "running", "waiting"] as const;

export function TaskSummary({ theme, hosts, tasks, anchor, onClose, onOpen }: {
  theme: Theme; hosts: readonly PluginHostSummary[]; tasks: readonly Task[];
  anchor: View | null; onClose(): void; onOpen(agent: AgentRef): void;
}) {
  const { t } = useTranslation(messages);
  const { colors } = theme;
  const [host, setHost] = useState("");
  const selected = hosts.some(h => h.serverId === host) ? host : "";
  const size = fontSize(theme, "sm", 13);
  const visible = tasks.filter(task => !selected || task.agent.hostId === selected);
  return <Popover title={t("tasks")} theme={theme} anchor={anchor} onClose={onClose} width={328} preferredHeight={430}>
    {hosts.length > 1 && <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>
      {[{ serverId: "", label: t("allHosts") }, ...hosts].map(h =>
        <Pressable key={h.serverId} accessibilityRole="radio" aria-checked={selected === h.serverId}
          testID={"workspace-tasks-host-" + h.serverId} onPress={() => setHost(h.serverId)}
          style={{ borderRadius: 5, padding: 7, maxWidth: "100%", backgroundColor: selected === h.serverId ? colors.surface2 : colors.surface1 }}>
          <Text numberOfLines={1} style={{ color: selected === h.serverId ? colors.accent : colors.foreground, fontSize: size }}>{h.label || h.serverId}</Text>
        </Pressable>)}
    </View>}
    {!visible.length && <Text style={{ color: colors.foregroundMuted, fontSize: size }}>{t("noTasks")}</Text>}
    {categories.map(status => {
      const items = visible.filter(task => task.status === status);
      if (!items.length) return null;
      return <View key={status}>
        <Text accessibilityRole="header" style={{ fontSize: size, fontWeight: "600", color: colors.foregroundMuted }}>
          {t(`statuses.${status}`)} · {items.length}
        </Text>
        {items.map(task => <TaskRow key={task.agent.key} task={task} theme={theme}
          host={hosts.find(h => h.serverId === task.agent.hostId)?.label || task.agent.hostId}
          onPress={() => { onClose(); onOpen(task.agent); }} />)}
      </View>;
    })}
  </Popover>;
}

function TaskRow({ task, theme, host, onPress }: { task: Task; theme: Theme; host: string; onPress(): void }) {
  const { t } = useTranslation(messages);
  const agent = useAgent(task.agent, a => ({ title: a.title, provider: a.provider }));
  const workspace = useWorkspace(task.workspace, w => (w.projectDisplayName || t("ungrouped")) + " / " + workspaceLabel(w).label);
  if (!agent || !workspace) return null;
  const { colors } = theme;
  return <Pressable accessibilityRole="button" testID={"workspace-task-" + task.agent.id} onPress={onPress}
    style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 8, padding: 6, minHeight: 46,
      borderRadius: 6, backgroundColor: pressed ? colors.surface2 : undefined })}>
    <ProviderIcon provider={agent.provider} hostId={task.agent.hostId} color={colors.foregroundMuted} size={16} />
    <View style={{ flex: 1 }}>
      <Text numberOfLines={1} style={{ fontSize: fontSize(theme, "sm", 13), color: colors.foreground }}>{agent.title || t("untitledAgent")}</Text>
      <Text numberOfLines={1} style={{ fontSize: fontSize(theme, "sm", 13) - 1, color: colors.foregroundMuted }}>{host} · {workspace}</Text>
    </View>
  </Pressable>;
}
