import {
  useAgents, useProject, useTranslation, type PluginHostSummary, type PluginSidebarViewProps, type ProjectRef,
} from "@getpaseo/plugin/client";
import { Icon, Modal, TextInput } from "@getpaseo/plugin/client/ui";
import { useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { EMPTY_FILTERS, type SidebarFilters } from "./filter";
import { messages } from "./messages";
import { SESSION_STATUSES } from "./status";
import { fontSize } from "./theme";

type Theme = PluginSidebarViewProps["theme"];

export function SidebarToolbar({
  theme, compact, query, setQuery, hosts, projects, filters, setFilters,
}: {
  theme: Theme;
  compact: boolean;
  query: string;
  setQuery(value: string): void;
  hosts: readonly PluginHostSummary[];
  projects: readonly ProjectRef[];
  filters: SidebarFilters;
  setFilters(next: SidebarFilters): void;
}) {
  const { t } = useTranslation(messages);
  const { colors } = theme;
  const [open, setOpen] = useState(false);
  const filtered = Object.values(filters).some((values) => values.length > 0);
  return (
    <>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, padding: 6 }}>
        <View style={{
          flex: 1, flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0,
          minHeight: compact ? 42 : 32, paddingHorizontal: 8, borderRadius: 6,
          backgroundColor: colors.surface1, borderWidth: 1, borderColor: colors.border,
        }}>
          <Icon name="Search" size={15} color={colors.foregroundMuted} />
          <TextInput
            accessibilityLabel={t("search")}
            placeholder={t("search")}
            placeholderTextColor={colors.foregroundMuted}
            testID="workspace-tree-search"
            value={query}
            onChangeText={setQuery}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            style={{ flex: 1, minWidth: 0, fontSize: fontSize(theme, "sm", 13), color: colors.foreground, paddingVertical: 4 }}
          />
          {query !== "" && <Pressable
            accessibilityRole="button" accessibilityLabel={t("clearSearch")}
            hitSlop={6} testID="workspace-tree-clear-search" onPress={() => setQuery("")}
            style={{ width: 22, height: 26, justifyContent: "center", alignItems: "center" }}
          >
            <Icon name="X" size={14} color={colors.foregroundMuted} />
          </Pressable>}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("filter")}
          aria-pressed={filtered}
          testID="workspace-tree-filter"
          onPress={() => setOpen(true)}
          style={({ pressed }) => ({
            width: compact ? 42 : 32, height: compact ? 42 : 32, alignItems: "center", justifyContent: "center",
            borderRadius: 6, borderWidth: 1, borderColor: filtered ? colors.accent : colors.border,
            backgroundColor: pressed || filtered ? colors.surface2 : colors.surface1,
          })}
        >
          <Icon name="ListFilter" size={16} color={filtered ? colors.accent : colors.foregroundMuted} />
        </Pressable>
      </View>
      {open && <FilterDialog theme={theme} hosts={hosts} projects={projects} filters={filters}
        setFilters={setFilters} onClose={() => setOpen(false)} />}
    </>
  );
}

function FilterDialog({ hosts, projects, theme, filters, setFilters, onClose }: {
  hosts: readonly PluginHostSummary[];
  projects: readonly ProjectRef[];
  theme: Theme;
  filters: SidebarFilters;
  setFilters(next: SidebarFilters): void;
  onClose(): void;
}) {
  const { t } = useTranslation(messages);
  const providers = useAgents({ where: (agent) => !agent.background, groupBy: (agent) => agent.provider });
  const labels = new Map(hosts.map((host) => [host.serverId, host.label]));
  const filtered = Object.values(filters).some((values) => values.length > 0);
  function toggle<Key extends keyof SidebarFilters>(key: Key, value: SidebarFilters[Key][number]) {
    const selected: readonly string[] = filters[key];
    const next = selected.includes(value) ? selected.filter((choice) => choice !== value) : [...selected, value];
    setFilters({ ...filters, [key]: next });
  }

  return (
    <Modal title={t("filter")} open onOpenChange={(open) => { if (!open) onClose(); }}>
      <Modal.Content>
        {hosts.length > 0 && <FilterGroup title={t("hosts")} theme={theme}>
          {hosts.map(({ serverId, label }) => <Chip key={serverId} theme={theme}
            name={label || serverId} selected={filters.hosts.includes(serverId)}
            onPress={() => toggle("hosts", serverId)} testID={"workspace-filter-host-" + serverId} />)}
        </FilterGroup>}
        {projects.length > 0 && <FilterGroup title={t("projects")} theme={theme}>
          {projects.map((project) => <ProjectChip key={project.key} project={project} theme={theme}
            hostLabel={hosts.length > 1 ? labels.get(project.hostId) || project.hostId : undefined}
            selected={filters.projects.includes(project.key)} onPress={() => toggle("projects", project.key)} />)}
        </FilterGroup>}
        {providers.length > 0 && <FilterGroup title={t("providers")} theme={theme}>
          {providers.map(({ key }) => <Chip key={key} theme={theme}
            name={key} selected={filters.providers.includes(key)} onPress={() => toggle("providers", key)}
            testID={"workspace-filter-provider-" + key} />)}
        </FilterGroup>}
        <FilterGroup title={t("status")} theme={theme}>
          {SESSION_STATUSES.map((status) => <Chip key={status} theme={theme}
            name={t(`statuses.${status}`)} selected={filters.statuses.includes(status)}
            onPress={() => toggle("statuses", status)} testID={"workspace-filter-status-" + status} />)}
        </FilterGroup>
        {filtered && <Pressable accessibilityRole="button" onPress={() => setFilters(EMPTY_FILTERS)}
          testID="workspace-filter-reset" style={{ minHeight: 34, justifyContent: "center" }}>
          <Text style={{ color: theme.colors.accent }}>{t("clearFilters")}</Text>
        </Pressable>}
      </Modal.Content>
    </Modal>
  );
}

function FilterGroup({ title, theme, children }: { title: string; theme: Theme; children: ReactNode }) {
  return <View style={{ gap: 6 }}>
    <Text accessibilityRole="header" style={{ color: theme.colors.foregroundMuted, fontWeight: "600" }}>{title}</Text>
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>{children}</View>
  </View>;
}

function ProjectChip({ project, theme, hostLabel, selected, onPress }: {
  project: ProjectRef;
  theme: Theme;
  hostLabel?: string;
  selected: boolean;
  onPress(): void;
}) {
  const name = useProject(project, (entry) => entry.displayName);
  if (!name) return null;
  return <Chip theme={theme} name={hostLabel ? name + " · " + hostLabel : name} selected={selected} onPress={onPress}
    testID={"workspace-filter-project-" + project.hostId + "-" + project.id} />;
}

function Chip({ theme, name, selected, testID, onPress }: {
  theme: Theme;
  name: string;
  selected: boolean;
  testID: string;
  onPress(): void;
}) {
  const { colors } = theme;
  return <Pressable
    accessibilityRole="checkbox" aria-checked={selected}
    testID={testID} onPress={onPress}
    style={{
      minHeight: 34, maxWidth: "100%", justifyContent: "center", paddingHorizontal: 9, borderRadius: 6,
      backgroundColor: selected ? colors.surface2 : colors.surface1,
      borderWidth: 1, borderColor: selected ? colors.accent : colors.border,
    }}
  >
    <Text numberOfLines={1} style={{ color: selected ? colors.accent : colors.foreground }}>{name}</Text>
  </Pressable>;
}
