import {
  useAgents, useProject, useTranslation, useWorkspaces, type PluginHostSummary, type PluginSidebarViewProps, type ProjectRef, type AgentRef,
} from "@getpaseo/plugin/client";
import { Icon, TextInput } from "@getpaseo/plugin/client/ui";
import { useContext, useRef, useState, type ReactNode } from "react";
import { Popover } from "./popover";
import { Pressable, Text, View } from "react-native";
import { EMPTY_FILTERS, type SidebarFilters } from "./filter";
import { messages } from "./messages";
import { labelChoices } from "./labels";
import { Catalog, LabelDot } from "./label-display";
import { LabelManager } from "./label-manager";
import { SESSION_STATUSES } from "./status";
import { fontSize } from "./theme";
import type { ChildOrder, SortOptions } from "./project-sort";
import type { ProjectGroup } from "./tree";
import type { Task } from "./status";
import { TaskSummary } from "./task-summary";

type Theme = PluginSidebarViewProps["theme"];
export type ToolbarPanel = "sort" | "filter" | "tasks" | null;
interface LabelControls {
  retryCatalog(): void;
  retryMigration?: () => void;
  showLabels: boolean;
  toggleLabels(): void;
  savingLabels: boolean;
}

export function SidebarToolbar({
  theme, compact, query, setQuery, hosts, projects, filters, setFilters, panel, setPanel,
  order, setOrder, sortDisabled, showGit, toggleGit, summary, openTask, locate, setExpanded, ...labelControls
}: LabelControls & {
  panel: ToolbarPanel;
  setPanel(value: ToolbarPanel): void;
  sortDisabled: boolean;
  theme: Theme;
  compact: boolean;
  query: string;
  setQuery(value: string): void;
  hosts: readonly PluginHostSummary[];
  projects: readonly ProjectGroup[];
  filters: SidebarFilters;
  setFilters(next: SidebarFilters): void;
  order: SortOptions;
  setOrder(next: SortOptions): void;
  showGit: boolean;
  toggleGit(): void;
  summary: { pending: number; tasks: readonly Task[] };
  openTask?: (agent: AgentRef) => void;
  locate?: () => void;
  setExpanded(open: boolean): void;
}) {
  const { t } = useTranslation(messages);
  const { colors } = theme;
  const filterButton = useRef<View>(null);
  const sortButton = useRef<View>(null);
  const taskButton = useRef<View>(null);
  const running = summary.tasks.filter(task => task.status === "running").length;
  const sortOpen = panel === "sort";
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
          ref={sortButton}
          accessibilityRole="button"
          accessibilityLabel={t("sortProjects")}
          aria-pressed={sortOpen}
          testID="workspace-tree-sort"
          disabled={sortDisabled}
          onPress={() => setPanel("sort")}
          style={({ pressed }) => ({
            width: compact ? 42 : 32, height: compact ? 42 : 32, alignItems: "center", justifyContent: "center",
            borderRadius: 6, borderWidth: 1, borderColor: sortOpen ? colors.accent : colors.border,
            backgroundColor: pressed || sortOpen ? colors.surface2 : colors.surface1,
          })}
        >
          <Icon name="ArrowDownAZ" size={16} color={sortOpen ? colors.accent : colors.foregroundMuted} />
        </Pressable>
        <Pressable
          ref={filterButton}
          accessibilityRole="button"
          accessibilityLabel={t("filter")}
          aria-pressed={filtered}
          testID="workspace-tree-filter"
          onPress={() => setPanel("filter")}
          style={({ pressed }) => ({
            width: compact ? 42 : 32, height: compact ? 42 : 32, alignItems: "center", justifyContent: "center",
            borderRadius: 6, borderWidth: 1, borderColor: filtered ? colors.accent : colors.border,
            backgroundColor: pressed || filtered ? colors.surface2 : colors.surface1,
          })}
        >
          <Icon name="ListFilter" size={16} color={filtered ? colors.accent : colors.foregroundMuted} />
        </Pressable>
      </View>
      <View style={{ flexDirection: "row", gap: 2, alignItems: "center", paddingHorizontal: 6, paddingBottom: 3 }}>
        <Pressable ref={taskButton} testID="workspace-tasks" accessibilityRole="button" aria-expanded={panel === "tasks"}
          accessibilityLabel={t("tasks")} disabled={!openTask} onPress={() => setPanel("tasks")}
          style={({ pressed }) => ({ flex: 1, flexDirection: "row", gap: 6, alignItems: "center", minHeight: compact ? 40 : 28,
            borderRadius: 5, paddingHorizontal: 5, opacity: openTask ? 1 : 0.5, backgroundColor: pressed || panel === "tasks" ? colors.surface2 : undefined })}>
          <Icon name="Inbox" size={15} color={summary.pending ? colors.statusWarning : colors.foregroundMuted} />
          <Text numberOfLines={1} testID="workspace-pending" style={{ color: summary.pending ? colors.foreground : colors.foregroundMuted, fontSize: fontSize(theme, "sm", 13) }}>
            {t("pendingCount", { count: summary.pending })}
          </Text>
          {running > 0 && <Text numberOfLines={1} style={{ fontSize: fontSize(theme, "sm", 13), color: colors.foregroundMuted, flexShrink: 1 }}>
            {t("runningCount", { count: running })}
          </Text>}
          <Icon name="ChevronDown" size={12} color={colors.foregroundMuted} />
        </Pressable>
        {([
          ["locate", "LocateFixed", locate],
          ["collapseAll", "ChevronsDownUp", () => setExpanded(false)],
          ["expandAll", "ChevronsUpDown", () => setExpanded(true)],
        ] as const).map(([name, icon, action]) => <Pressable key={name} accessibilityLabel={t(name)} accessibilityRole="button"
          testID={"workspace-" + name} disabled={!action} onPress={action}
          style={({ pressed }) => ({ width: compact ? 40 : 28, height: compact ? 40 : 28, borderRadius: 5,
            alignItems: "center", justifyContent: "center", opacity: action ? 1 : 0.4, backgroundColor: pressed ? colors.surface2 : undefined })}>
          <Icon name={icon} size={15} color={colors.foregroundMuted} />
        </Pressable>)}
      </View>
      {panel === "tasks" && openTask && <TaskSummary anchor={taskButton.current} theme={theme} hosts={hosts} tasks={summary.tasks}
        onOpen={openTask} onClose={() => setPanel(null)} />}
      {sortOpen && <SortDialog anchor={sortButton.current} theme={theme} order={order} showGit={showGit} toggleGit={toggleGit}
        onSelect={(next) => { setOrder(next); setPanel(null); }} onClose={() => setPanel(null)} />}
      {panel === "filter" && <FilterDialog anchor={filterButton.current} {...labelControls} theme={theme} hosts={hosts} projects={projects} filters={filters}
        setFilters={setFilters} onClose={() => setPanel(null)} />}
    </>
  );
}

function SortDialog({ anchor, theme, order, onSelect, onClose, showGit, toggleGit }: {
  anchor: View | null;
  theme: Theme;
  order: SortOptions;
  onSelect(next: SortOptions): void;
  onClose(): void;
  showGit: boolean;
  toggleGit(): void;
}) {
  const { t } = useTranslation(messages);
  const [level, setLevel] = useState<keyof SortOptions>("order");
  const options: ChildOrder[] = level === "order" ? ["dictionary", "recent"] : ["dictionary", "recent", "newest", "oldest"];
  const names = { dictionary: "sortDictionary", recent: "sortRecent", newest: "sortNewest", oldest: "sortOldest" } as const;
  const { colors } = theme;
  const size = fontSize(theme, "sm", 13);
  return <Popover title={t("sortProjects")} anchor={anchor} theme={theme} onClose={onClose} width={308} preferredHeight={330}>
    <View style={{ flexDirection: "row", borderRadius: 7, backgroundColor: colors.surface2, padding: 3 }}>
      {([["order", "projects"], ["workspace", "workspaces"], ["session", "sessions"]] as const).map(([id, name]) =>
        <Pressable key={id} accessibilityRole="tab" aria-selected={id === level} testID={"workspace-sort-tab-" + id}
          onPress={() => setLevel(id)} style={{ flex: 1, borderRadius: 5, justifyContent: "center", alignItems: "center",
            minHeight: 32, backgroundColor: level === id ? colors.surface1 : undefined }}>
          <Text numberOfLines={1} adjustsFontSizeToFit style={{ color: level === id ? colors.foreground : colors.foregroundMuted, fontSize: size }}>{t(name)}</Text>
        </Pressable>)}
    </View>
    {options.map(value => <Pressable key={value} accessibilityRole="radio" aria-checked={order[level] === value}
      testID={"workspace-sort-" + value} onPress={() => onSelect({ ...order, [level]: value })}
      style={({ pressed }) => ({ minHeight: 32, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 8,
        borderRadius: 5, backgroundColor: pressed ? colors.surface2 : undefined })}>
      <Icon name={order[level] === value ? "CircleCheck" : "Circle"} size={15} color={order[level] === value ? colors.accent : colors.foregroundMuted} />
      <Text style={{ color: colors.foreground, fontSize: size }}>{t(names[value])}</Text>
    </Pressable>)}
    <Pressable accessibilityRole="switch" aria-checked={showGit} onPress={toggleGit} testID="workspace-show-git"
      style={{ flexDirection: "row", alignItems: "center", minHeight: 38, gap: 8, paddingHorizontal: 8, borderTopWidth: 1, borderColor: colors.border }}>
      <Icon name={showGit ? "SquareCheck" : "Square"} size={15} color={showGit ? colors.accent : colors.foregroundMuted} />
      <Text style={{ fontSize: size, color: colors.foreground }}>{t("showGit")}</Text>
    </Pressable>
  </Popover>;
}

function FilterDialog({ anchor, hosts, projects, theme, filters, setFilters, onClose, showLabels, toggleLabels, savingLabels, retryCatalog, retryMigration }: LabelControls & {
  anchor: View | null;
  hosts: readonly PluginHostSummary[];
  projects: readonly ProjectGroup[];
  theme: Theme;
  filters: SidebarFilters;
  setFilters(next: SidebarFilters): void;
  onClose(): void;
}) {
  const { t } = useTranslation(messages);
  const providers = useAgents({ where: (agent) => !agent.background, groupBy: (agent) => agent.provider });
  const labels = new Map(hosts.map((host) => [host.serverId, host.label]));
  const catalog = useContext(Catalog);
  const [managing, setManaging] = useState(false);
  const groups = useWorkspaces({ where: (workspace) => !workspace.background, groupBy: (workspace) => workspace.labels });
  // Retain selected names when a host goes offline or the last assignment is removed.
  const choices = labelChoices([...(catalog?.labels.map((label) => label.name) ?? []), ...groups.map((group) => group.key), ...filters.labels]);
  const filtered = Object.values(filters).some((values) => values.length > 0);
  function toggle<Key extends keyof SidebarFilters>(key: Key, value: SidebarFilters[Key][number]) {
    const selected: readonly string[] = filters[key];
    const next = selected.includes(value) ? selected.filter((choice) => choice !== value) : [...selected, value];
    setFilters({ ...filters, [key]: next });
  }

  if (managing && catalog) return <Popover title={t("manageLabels")} anchor={anchor} theme={theme} onClose={onClose} width={334}>
    <LabelManager key={catalog.hostId} theme={theme} catalog={catalog} host={labels.get(catalog.hostId) || catalog.hostId}
      back={() => setManaging(false)} />
  </Popover>;
  return (
    <Popover title={t("filter")} anchor={anchor} theme={theme} onClose={onClose} width={334} preferredHeight={510}>
        {hosts.length > 0 && <FilterGroup title={t("hosts")} theme={theme}>
          {hosts.map(({ serverId, label }) => <Chip key={serverId} theme={theme}
            name={label || serverId} selected={filters.hosts.includes(serverId)}
            onPress={() => toggle("hosts", serverId)} testID={"workspace-filter-host-" + serverId} />)}
        </FilterGroup>}
        {projects.length > 0 && <FilterGroup title={t("projects")} theme={theme}>
          {projects.map((project) => project.kind === "ungrouped"
            ? <Chip key={project.key} theme={theme} selected={filters.projects.includes(project.key)}
                testID={"workspace-filter-ungrouped-" + project.hostId} onPress={() => toggle("projects", project.key)}
                name={t("ungrouped") + (hosts.length > 1 ? " · " + (labels.get(project.hostId) || project.hostId) : "")} />
            : <ProjectChip key={project.key} project={project} theme={theme}
            hostLabel={hosts.length > 1 ? labels.get(project.hostId) || project.hostId : undefined}
            selected={filters.projects.includes(project.key)} onPress={() => toggle("projects", project.key)} />)}
        </FilterGroup>}
        <FilterGroup title={t("labels")} theme={theme}>
          {choices.map(({ key, name }) => <Chip key={key} theme={theme} name={name}
            leading={<LabelDot name={name} theme={theme} />} disabled={savingLabels}
            selected={filters.labels.includes(key)} onPress={() => toggle("labels", key)}
            testID={"workspace-filter-label-" + key} />)}
          <Chip theme={theme} name={t("unlabelled")} disabled={savingLabels}
            selected={filters.labels.includes("")} onPress={() => toggle("labels", "")}
            testID="workspace-filter-unlabelled" />
        </FilterGroup>
        {retryMigration && <Pressable accessibilityRole="button" disabled={savingLabels} onPress={retryMigration}
          testID="workspace-label-retry-save" style={{ paddingVertical: 6 }}>
          <Text style={{ fontSize: fontSize(theme, "sm", 13), color: theme.colors.statusWarning }}>
            {t("labelPreferenceError")} · {t("retry")}
          </Text>
        </Pressable>}
        {catalog ? <Pressable accessibilityRole="button" onPress={() => setManaging(true)} testID="workspace-manage-labels"
          style={{ flexDirection: "row", alignItems: "center", gap: 5, minHeight: 30 }}>
          <Text style={{ fontSize: fontSize(theme, "sm", 13), color: theme.colors.accent }}>{t("manageLabels")}</Text>
          <Icon name="ChevronRight" size={14} color={theme.colors.accent} />
        </Pressable> : <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Text style={{ flex: 1, fontSize: fontSize(theme, "sm", 13), color: theme.colors.foregroundMuted }}>{t("labelFallback")}</Text>
          <Pressable accessibilityRole="button" onPress={retryCatalog} testID="workspace-label-retry" style={{ padding: 6 }}>
            <Text style={{ fontSize: fontSize(theme, "sm", 13), color: theme.colors.accent }}>{t("retry")}</Text>
          </Pressable>
        </View>}
        <Pressable accessibilityRole="switch" aria-checked={showLabels} accessibilityLabel={t("showLabels")}
          disabled={savingLabels} onPress={toggleLabels} testID="workspace-show-labels"
          style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 36 }}>
          <Icon name={showLabels ? "SquareCheck" : "Square"} size={16}
            color={showLabels ? theme.colors.accent : theme.colors.foregroundMuted} />
          <Text style={{ fontSize: fontSize(theme, "sm", 13), color: theme.colors.foreground }}>{t("showLabels")}</Text>
        </Pressable>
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
        {filtered && <Pressable accessibilityRole="button" disabled={savingLabels && filters.labels.length > 0} onPress={() => setFilters(EMPTY_FILTERS)}
          testID="workspace-filter-reset" style={{ minHeight: 34, justifyContent: "center" }}>
          <Text style={{ fontSize: fontSize(theme, "sm", 13), color: theme.colors.accent }}>{t("clearFilters")}</Text>
        </Pressable>}
    </Popover>
  );
}

function FilterGroup({ title, theme, children }: { title: string; theme: Theme; children: ReactNode }) {
  return <View style={{ gap: 6 }}>
    <Text accessibilityRole="header" style={{ fontSize: fontSize(theme, "sm", 13), color: theme.colors.foregroundMuted, fontWeight: "600" }}>{title}</Text>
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

function Chip({ theme, name, selected, testID, onPress, leading, disabled }: {
  theme: Theme;
  leading?: ReactNode;
  disabled?: boolean;
  name: string;
  selected: boolean;
  testID: string;
  onPress(): void;
}) {
  const { colors } = theme;
  return <Pressable
    accessibilityRole="checkbox" aria-checked={selected}
    testID={testID} onPress={onPress} disabled={disabled}
    style={{
      flexDirection: "row", alignItems: "center", gap: 6,
      minHeight: 34, maxWidth: "100%", justifyContent: "center", paddingHorizontal: 9, borderRadius: 6,
      backgroundColor: selected ? colors.surface2 : colors.surface1,
      borderWidth: 1, borderColor: selected ? colors.accent : colors.border,
    }}
  >
    {leading}
    <Text numberOfLines={1} style={{ fontSize: fontSize(theme, "sm", 13), flexShrink: 1, color: selected ? colors.accent : colors.foreground }}>{name}</Text>
  </Pressable>;
}
