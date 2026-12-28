import {
  useAgent,
  useAgents,
  useHosts,
  usePaseo,
  useProject,
  useProjects,
  useSettings,
  useSubscription,
  useTranslation,
  useWorkspace,
  useWorkspaces,
  type AgentRef,
  type PluginSidebarViewProps,
  type ProjectRef,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import { FlatList, Icon, ProviderIcon, useToast } from "@getpaseo/plugin/client/ui";
import * as pluginUi from "@getpaseo/plugin/client/ui";
import { useDeferredValue, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentType, type ReactNode } from "react";
import { ActivityIndicator, Platform, Pressable, Text, View } from "react-native";
import { RenameFailureDialog, RowMenu, type MenuStage, type MenuTarget } from "./menu";
import { activeRenames, titleKey } from "../shared/titles";
import type { RenameTasks } from "./rename-tasks";
import { selectWorkspace, type Selection } from "./selection";
import { SelectionBar } from "./selection-bar";
import { messages } from "./messages";
import { EMPTY_FILTERS, filterTree, type SidebarFilters } from "./filter";
import { FilterResults } from "./filter-results";
import { SidebarToolbar, type ToolbarPanel } from "./toolbar";
import { aggregateGroupStatuses, isAgentActive, isWorking, sessionStatus, type SessionStatus } from "./status";
import { StatusMark } from "./status-mark";
import { fontSize } from "./theme";
import { hostBackground, HostColorPicker, hostColors, selectedColor } from "./host-colors";
import { Catalog, labelPreferences, WorkspaceLabels } from "./label-display";
import { migrateFilters, type HostLabelChange } from "./labels";
import { watchLabels, type LabelCatalog } from "../shared/labels";
import { ClickPoint, CompactLayout, type Point } from "./popover";
import { hostKey, visibleRows, withHostHeaders, workspaceLabel, type HostHeader, type TreeData, type TreeRow } from "./tree";
import { arrangeRows } from "./row-order";
import { useRowOrder, type RowDrag } from "./use-row-order";
import { registerRow } from "./web";
import { sortProjects } from "./tree";
import { projectActivity, projectSortPreferences, type ProjectSortOrder } from "./project-sort";
import { useCompletedTurns } from "./activity";

type RowProps = Pick<PluginSidebarViewProps, "theme" | "layout"> & {
  row: TreeRow;
  drag: RowDrag;
  anchors: Map<string, View>;
  active: boolean;
  selecting: boolean;
  checked: boolean;
  renaming: boolean;
  startAutomatic(target: MenuTarget): void;
  open(shift: boolean): void;
  toggle(): void;
  showMenu(target: MenuTarget, stage: MenuStage): void;
  togglePin(target: MenuTarget): void;
  newWorkspace(reference: ProjectRef): void;
};

const noAgents: readonly AgentRef[] = [];
const ROW_CONTENT_PADDING = 3;
const ROW_ICON_GAP = 6;
const SESSION_PIN = "paseo-workspace-sidebar.pinnedAt";
const EMPTY_INDEX = { projectText: new Map(), workspaceText: new Map(), workspaceLabels: new Map(), session: new Map() };
const ProjectIcon = (pluginUi as typeof pluginUi & {
  ProjectIcon?: ComponentType<{ project: ProjectRef; displayName: string; size: number }>;
}).ProjectIcon; // Paseo 0.20 uses the folder icon fallback.

function sessionPin(metadata: Readonly<Record<string, unknown>>) {
  const value = metadata[SESSION_PIN];
  return typeof value === "string" ? value : "";
}

function byNewestPin(left: string | null, right: string | null) {
  return (right ?? "").localeCompare(left ?? "");
}

function setMembership(current: Set<string>, key: string, included: boolean) {
  if (current.has(key) === included) return current;
  const next = new Set(current);
  if (included) next.add(key);
  else next.delete(key);
  return next;
}

export function Sidebar({ active, navigation, theme, layout, tasks }: PluginSidebarViewProps & { tasks: RenameTasks }) {
  const { t } = useTranslation(messages);
  const paseo = usePaseo();
  const toast = useToast();
  const hosts = useHosts();
  const [catalog, setCatalog] = useState<LabelCatalog | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [labelChanges, setLabelChanges] = useState<HostLabelChange[]>([]);
  const labelStream = useSubscription(watchLabels, { attempt }, (event) => {
    setCatalog(event);
    if (event?.change) {
      const { hostId, change } = event;
      setLabelChanges((queue) => [...queue, { hostId, change }]);
    }
  });
  const labelGroups = useWorkspaces({ where: (workspace) => !workspace.background, groupBy: (workspace) => workspace.labels });
  const colors = useSettings(hostColors);
  const [colorTarget, setColorTarget] = useState<{ host: HostHeader; anchor: View; point?: Point } | null>(null);
  const [toolbarPanel, setToolbarPanel] = useState<ToolbarPanel>(null);
  const anchors = useRef(new Map<string, View>()).current;
  const projects = useProjects({ orderBy: "displayName" });
  const workspaceGroups = useWorkspaces({
    where: (workspace) => !workspace.background,
    groupBy: (workspace) => workspace.project.key,
    orderBy: (left, right) => byNewestPin(left.pinnedAt, right.pinnedAt)
      || (right.createdAt ?? "").localeCompare(left.createdAt ?? ""),
  });
  const activityGroups = useWorkspaces({
    where: (workspace) => !workspace.background && workspace.indicator !== "done",
    groupBy: (workspace) => [
      JSON.stringify([workspace.project.key, workspace.indicator]),
      JSON.stringify([hostKey(workspace.hostId), workspace.indicator]),
    ],
  });
  const activityWorkspaces = useWorkspaces({
    where: (workspace) => !workspace.background,
    groupBy: (workspace) => JSON.stringify([workspace.project.key, workspace.lastPromptAt]),
  });
  const agentGroups = useAgents({
    where: (agent) => !agent.background,
    groupBy: (agent) => agent.workspace.key,
    orderBy: (left, right) => byNewestPin(sessionPin(left.metadata), sessionPin(right.metadata))
      || left.createdAt.localeCompare(right.createdAt),
  });
  const activeGroups = useAgents({
    where: isAgentActive,
    groupBy: (agent) => agent.workspace.key,
  });
  const order = useRowOrder();
  const pinnedWorkspaces = useWorkspaces({ where: (workspace) => !!workspace.pinnedAt });
  const pinnedAgents = useAgents({ where: (agent) => !!sessionPin(agent.metadata) });
  const { ordered: workspaces, siblings: workspaceSiblings } = useMemo(
    () => arrangeRows(workspaceGroups, pinnedWorkspaces, order.saved), [workspaceGroups, pinnedWorkspaces, order.saved]);
  const { ordered: agents, siblings: agentSiblings } = useMemo(
    () => arrangeRows(agentGroups, pinnedAgents, order.saved), [agentGroups, pinnedAgents, order.saved]);
  const sortSettings = useSettings(projectSortPreferences);
  const projectSort: ProjectSortOrder = sortSettings.status === "ready" ? sortSettings.values.order : "dictionary";
  const turns = useCompletedTurns(projectSort === "recent");
  const recentProjects = useMemo(() => projectActivity(activityWorkspaces, agents, turns), [activityWorkspaces, agents, turns]);
  const orderedProjects = useMemo(() => sortProjects(projects, projectSort, recentProjects), [projects, projectSort, recentProjects]);
  const groupStatuses = useMemo(() => aggregateGroupStatuses(activityGroups), [activityGroups]);
  const busyWorkspaces = useMemo(() => new Set(activeGroups.map(({ key }) => key)), [activeGroups]);
  const tree = useMemo(() => ({ projects: orderedProjects, workspaces, agents }), [orderedProjects, workspaces, agents]);
  const [closedGroups, setClosedGroups] = useState(new Set<string>());
  const [openWorkspaces, setOpenWorkspaces] = useState(new Set<string>());
  const [collapsedResults, setCollapsedResults] = useState(new Set<string>());
  const [search, setSearch] = useState("");
  const query = useDeferredValue(search.trim());
  const [sessionFilters, setFilters] = useState(EMPTY_FILTERS);
  const preferences = useSettings(labelPreferences);
  const savingPreferences = useRef(false);
  const [migrationFailed, setMigrationFailed] = useState(false);
  const showLabels = preferences.status !== "ready" || preferences.values.visible;
  const savedLabels = preferences.status === "ready" ? preferences.values.selected : sessionFilters.labels;
  const selectedLabels = useMemo(() => migrateFilters(savedLabels, labelChanges, labelGroups),
    [savedLabels, labelChanges, labelGroups]);
  const filters = useMemo(() => ({ ...sessionFilters, labels: selectedLabels }), [sessionFilters, selectedLabels]);
  // Both local and remote edits arrive on this stream, including while the
  // filter panel is closed. Preserve their order across device settings saves.
  useEffect(() => {
    if (!labelChanges.length || preferences.status !== "ready" || preferences.saving || savingPreferences.current) return;
    if (selectedLabels === savedLabels) {
      setLabelChanges((queue) => queue.slice(labelChanges.length));
      setMigrationFailed(false);
    } else if (!migrationFailed) {
      setCollapsedResults(new Set());
      void saveLabels(showLabels, selectedLabels);
    }
  }, [labelChanges, preferences, savedLabels, selectedLabels, showLabels, migrationFailed]);
  const [menu, setMenu] = useState<{ target: MenuTarget; stage: MenuStage } | null>(null);
  const { pending, failures } = useSyncExternalStore(tasks.subscribe, tasks.snapshot);
  const [remoteRenames, setRemoteRenames] = useState(new Set<string>());
  const subscription = useSubscription(activeRenames, {}, (keys) => setRemoteRenames(new Set(keys)));
  const failure = failures[0];
  function isRenaming(ref: TreeRow["ref"]) {
    const key = titleKey(ref.hostId, ref);
    return pending.has(key) || (subscription.status === "live" && remoteRenames.has(key));
  }
  function startAutomatic(target: MenuTarget, sourceId?: string) {
    const ref = target.reference;
    if (ref.kind === "project" || isRenaming(ref)) return;
    const sources = agents.get(ref.key) ?? noAgents;
    const missingSource = sourceId && !sources.some((source) => source.id === sourceId);
    if (ref.kind === "workspace" && sources.length && (missingSource || (!sourceId && sources.length > 1))) {
      setMenu({ target, stage: "choose" });
      return;
    }
    setMenu(null);
    void tasks.start(target, ref.kind === "agent" ? ref.id : sources.length ? sourceId ?? sources[0].id : undefined);
  }
  const [selection, setSelection] = useState<Selection | null>(null);
  const pinning = useRef(new Set<string>());
  const expandResults = query.length > 0 || filters.providers.length > 0 || filters.statuses.length > 0 || filters.labels.length > 0;
  const filtering = expandResults || filters.hosts.length > 0 || filters.projects.length > 0;
  function siblings(ref: TreeRow["ref"]) {
    if (selection || filtering || search.trim() || ref.kind === "project") return;
    return (ref.kind === "agent" ? agentSiblings : workspaceSiblings).get(ref.key);
  }
  const activeWorkspaceKey = active.workspace?.key;
  const activeAgentKey = active.agent?.key;
  const activeHostId = active.agent?.hostId ?? active.workspace?.hostId;
  const activeProjectKey = activeWorkspaceKey
    ? workspaceGroups.find((group) => group.items.some(({ key }) => key === activeWorkspaceKey))?.key
    : undefined;

  useEffect(() => {
    for (const key of [activeHostId && hostKey(activeHostId), activeProjectKey]) {
      if (!key) continue;
      setClosedGroups((current) => setMembership(current, key, false));
      setCollapsedResults((current) => setMembership(current, key, false));
    }
    if (activeWorkspaceKey) {
      setOpenWorkspaces((current) => setMembership(current, activeWorkspaceKey, true));
      setCollapsedResults((current) => setMembership(current, activeWorkspaceKey, false));
    }
  }, [activeHostId, activeProjectKey, activeWorkspaceKey, activeAgentKey]);

  function updateSearch(value: string) {
    setSearch(value);
    setCollapsedResults(new Set());
  }

  async function setProjectSort(order: ProjectSortOrder) {
    if (sortSettings.status !== "ready" || sortSettings.saving) return;
    if (!await sortSettings.save({ order }, sortSettings.revision)) {
      // Another window may have changed the device preference. Refresh the
      // displayed order and revision before the user retries.
      await sortSettings.reload();
      toast.error(t("sortSaveFailed"));
    }
  }

  async function saveLabels(visible: boolean, selected: readonly string[]) {
    if (preferences.status !== "ready" || preferences.saving || savingPreferences.current) return;
    savingPreferences.current = true;
    const saved = await preferences.save({ visible, selected: [...selected] }, preferences.revision);
    savingPreferences.current = false;
    if (saved) {
      // Acknowledge only the batch represented by this write. Later events
      // must still run against the new settings revision.
      if (labelChanges.length) setLabelChanges((queue) => queue.slice(labelChanges.length));
      setMigrationFailed(false);
    } else {
      if (labelChanges.length) setMigrationFailed(true);
      toast.error(t("labelPreferenceError"));
      // A concurrent device write invalidates the revision. Re-read it so
      // retry keeps the other writer's visibility setting and selections.
      await preferences.reload();
    }
  }

  function updateFilters(value: SidebarFilters) {
    if (value.labels !== selectedLabels && (value.labels.length || selectedLabels.length)) {
      void saveLabels(showLabels, value.labels);
    }
    setFilters(value);
    setCollapsedResults(new Set());
  }

  async function togglePin({ reference, pinned }: MenuTarget) {
    if (reference.kind === "project" || pinning.current.has(reference.key)) return;
    pinning.current.add(reference.key);
    try {
      if (reference.kind === "workspace") {
        await paseo.workspaces.ref(reference).setPinned(!pinned);
      } else {
        await paseo.agents.ref(reference).setMetadata({ [SESSION_PIN]: pinned ? null : new Date().toISOString() });
      }
    } catch {
      toast.error(t("pinFailed"));
    } finally {
      pinning.current.delete(reference.key);
    }
  }

  function renderList(data: TreeData) {
    const collapsed = expandResults ? collapsedResults : closedGroups;
    const setCollapsed = expandResults ? setCollapsedResults : setClosedGroups;
    function toggleGroup(key: string) {
      setCollapsed((current) => setMembership(current, key, !current.has(key)));
    }
    const rows = withHostHeaders(visibleRows(
      data.projects, data.workspaces, data.agents, closedGroups, openWorkspaces,
      expandResults ? collapsedResults : undefined,
    ), hosts, collapsed);
    const visible = rows.flatMap((row) => "ref" in row && row.ref.kind === "workspace" ? [row.ref] : []);
    return (
      <FlatList
        data={rows}
        keyExtractor={(row) => "ref" in row ? row.ref.key : row.key}
        contentContainerStyle={{ paddingHorizontal: 6, paddingBottom: 12 }}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={<Text style={{ margin: 12, color: theme.colors.foregroundMuted }}>
          {t(filtering ? "noMatches" : "emptyProjects")}
        </Text>}
        renderItem={({ item: row }) => {
          if (!("ref" in row)) {
            return <HostRow host={row} theme={theme} compact={layout.compact}
              backgroundColor={hostBackground(theme, selectedColor(colors, row.hostId))}
              openColors={(anchor, point) => setColorTarget({ host: row, anchor, point })}
              status={row.expanded ? undefined : groupStatuses.get(row.key)} toggle={() => toggleGroup(row.key)} />;
          }
          const reference = row.ref;
          const props: RowProps = {
            row, theme, layout, anchors,
            drag: order.drag(reference.key, siblings(reference)),
            active: !selection && reference.key === (activeAgentKey ?? activeWorkspaceKey),
            selecting: !!selection,
            checked: selection?.refs.has(reference.key) ?? false,
            renaming: isRenaming(reference),
            startAutomatic,
            open: (shift) => {
              if (reference.kind === "workspace" && (selection || shift)) {
                setSelection((current) => selectWorkspace(current, reference, shift, visible));
                return;
              }
              if (selection) return;
              if (reference.kind === "workspace") {
                setOpenWorkspaces((current) => setMembership(current, reference.key, true));
                setCollapsedResults((current) => setMembership(current, reference.key, false));
                navigation.openWorkspace(reference);
              }
              if (reference.kind === "agent") navigation.openAgent(reference);
            },
            toggle: () => {
              if (expandResults || reference.kind === "project") {
                toggleGroup(reference.key);
              } else if (reference.kind === "workspace") {
                setOpenWorkspaces((current) => setMembership(current, reference.key, !current.has(reference.key)));
              }
            },
            showMenu: (target, stage) => setMenu({ target, stage }),
            togglePin: (target) => { void togglePin(target); },
            newWorkspace: navigation.openProject,
          };
          switch (reference.kind) {
            case "project": return <ProjectRow {...props} reference={reference}
              status={row.expandable && !row.expanded ? groupStatuses.get(reference.key) : undefined} />;
            case "workspace": return <WorkspaceRow {...props} reference={reference} showLabels={showLabels}
              working={busyWorkspaces.has(reference.key)} />;
            case "agent": return <AgentRow {...props} reference={reference} />;
          }
        }}
      />
    );
  }

  return (
    <CompactLayout.Provider value={layout.compact}>
    <Catalog.Provider value={labelStream.status === "live" ? catalog : null}>
    <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }} testID="workspace-sidebar-tree">
      <SidebarToolbar theme={theme} compact={layout.compact} query={search} setQuery={updateSearch}
        retryCatalog={() => { setCatalog(null); setAttempt((value) => value + 1); }}
        retryMigration={migrationFailed ? () => void saveLabels(showLabels, selectedLabels) : undefined}
        panel={toolbarPanel} setPanel={setToolbarPanel}
        sortDisabled={sortSettings.status !== "ready" || sortSettings.saving}
        showLabels={showLabels} toggleLabels={() => void saveLabels(!showLabels, selectedLabels)}
        savingLabels={preferences.saving || preferences.status !== "ready"}
        hosts={hosts} projects={orderedProjects} filters={filters} setFilters={updateFilters}
        projectSort={projectSort} setProjectSort={(order) => void setProjectSort(order)} />
      {expandResults
        ? <FilterResults data={tree} query={query} filters={filters} hosts={hosts}>{renderList}</FilterResults>
        : renderList(filtering ? filterTree(tree, filters, "", EMPTY_INDEX) : tree)}
      {selection && <SelectionBar selection={selection} setSelection={setSelection} hosts={hosts}
        busy={busyWorkspaces} theme={theme} overlay={!!colorTarget || !!toolbarPanel} />}
      <ClickPoint.Provider value={colorTarget?.point ?? (typeof menu?.stage === "object" ? menu.stage.point : undefined)}>
      {colorTarget && <HostColorPicker {...colorTarget} settings={colors} theme={theme} close={() => setColorTarget(null)} />}
      {menu && (
        <RowMenu
          key={menu.target.reference.key + (menu.stage === "choose" ? ":choose" : "")}
          target={menu.target}
          moves={order.actions(menu.target.reference.key, siblings(menu.target.reference))}
          anchor={anchors.get(menu.target.reference.key) ?? null}
          renaming={isRenaming(menu.target.reference)}
          startAutomatic={startAutomatic}
          initialStage={menu.stage}
          compact={layout.compact}
          theme={theme}
          workspaceAgents={menu.target.reference.kind === "workspace" ? agents.get(menu.target.reference.key) ?? noAgents : noAgents}
          onClose={() => setMenu(null)}
          onSelect={(ref) => setSelection(selectWorkspace(null, ref, false, []))}
          togglePin={togglePin}
          openProject={navigation.openProject}
        />
      )}
      </ClickPoint.Provider>
      {failure && !menu && !colorTarget && !toolbarPanel && !selection && <RenameFailureDialog failure={failure} theme={theme}
        key={failure.target.reference.key} anchor={anchors.get(failure.target.reference.key) ?? null}
        renaming={isRenaming(failure.target.reference)}
        dismiss={() => tasks.dismiss(failure)} retry={startAutomatic} />}
    </View>
    </Catalog.Provider>
    </CompactLayout.Provider>
  );
}

type ContextPress = { clientX?: number; clientY?: number; preventDefault(): void; stopPropagation(): void };
function clickPoint({ clientX, clientY }: ContextPress): Point | undefined {
  return clientX && clientY ? { x: clientX, y: clientY } : undefined;
}

function HostRow({ host, theme, compact, status, toggle, backgroundColor, openColors }: {
  host: HostHeader;
  theme: PluginSidebarViewProps["theme"];
  compact: boolean;
  backgroundColor: string;
  openColors(anchor: View, point?: Point): void;
  status?: SessionStatus;
  toggle(): void;
}) {
  const { colors } = theme;
  const { t } = useTranslation(messages);
  const button = useRef<View>(null);
  const longPressed = useRef(false);
  const webEvents = Platform.OS === "web" ? {
    onContextMenu(event: ContextPress) {
      event.preventDefault();
      event.stopPropagation();
      if (button.current) openColors(button.current, clickPoint(event));
    },
    onTouchStart() {
      longPressed.current = false;
    },
    onTouchEnd(event: { preventDefault(): void }) {
      // Suppress the touch-generated click on the newly opened sheet's backdrop.
      if (longPressed.current) event.preventDefault();
    },
  } : {};
  return <View {...webEvents}>
    <Pressable
      ref={button}
      accessibilityRole="button"
      accessibilityLabel={host.label}
      aria-expanded={host.expanded}
      accessibilityHint={t("hostColorHint")}
      onLongPress={() => {
        longPressed.current = true;
        if (button.current) openColors(button.current);
      }}
      testID={"workspace-tree-host-" + host.hostId}
      onPress={toggle}
      style={({ pressed }) => ({
        flexDirection: "row", alignItems: "center", gap: ROW_ICON_GAP, minHeight: compact ? 44 : 30,
        paddingHorizontal: 7, marginTop: 5, opacity: pressed ? 0.75 : host.online ? 1 : 0.65,
        backgroundColor, borderRadius: 6,
      })}>
      <Icon name={host.expanded ? "ChevronDown" : "ChevronRight"} size={13} color={colors.foreground} />
      <View style={{ width: 16, height: 16, alignItems: "center", justifyContent: "center" }}>
        <Icon name="Server" size={14} color={colors.foreground} />
        {status && status !== "done" && <StatusMark status={status} theme={theme} backgroundColor={backgroundColor} />}
      </View>
      <Text numberOfLines={1} style={{
        flex: 1, color: colors.foreground, fontWeight: "600", fontSize: fontSize(theme, "sm", 12),
      }}>{host.label}</Text>
    </Pressable>
  </View>;
}

function ProjectRow({ reference, status, ...props }: RowProps & { reference: ProjectRef; status?: SessionStatus }) {
  const project = useProject(reference, ({ displayName, rootPath }) => ({ displayName, rootPath }));
  if (!project) return null;
  const name = project.displayName;
  const icon = ProjectIcon ? <ProjectIcon project={reference} displayName={name} size={16} />
    : <Icon name="FolderGit2" size={16} color={props.theme.colors.foregroundMuted} />;
  return <SidebarRow
    {...props}
    target={{ reference, label: name, title: null, path: project.rootPath }}
    icon={icon}
    status={status}
  />;
}

function WorkspaceRow({ reference, working, showLabels, ...props }: RowProps & {
  reference: WorkspaceRef;
  working: boolean;
  showLabels: boolean;
}) {
  const workspace = useWorkspace(reference, ({ directory, name, branch, title, pinnedAt, archivingAt, indicator, labels }) => ({
    directory, name, branch, title, pinnedAt, archivingAt, indicator, labels,
  }));
  if (!workspace) return null;
  const { base, label } = workspaceLabel(workspace);
  return <SidebarRow
    {...props}
    target={{
      reference, label, title: workspace.title, placeholder: base, pinned: workspace.pinnedAt !== null,
      path: workspace.directory, branch: workspace.branch,
      canArchive: !working && !workspace.archivingAt && !isWorking(workspace.indicator),
    }}
    icon={<Icon name={workspace.branch ? "GitBranch" : "Folder"} size={16} color={props.theme.colors.foregroundMuted} />}
    labels={showLabels ? workspace.labels : undefined}
    status={props.row.expanded ? undefined : workspace.indicator}
  />;
}

function AgentRow({ reference, ...props }: RowProps & { reference: AgentRef }) {
  const { t } = useTranslation(messages);
  const agent = useAgent(reference, (snapshot) => ({
    title: snapshot.title, provider: snapshot.provider, status: sessionStatus(snapshot),
    working: isAgentActive(snapshot), pinned: !!sessionPin(snapshot.metadata),
  }));
  if (!agent) return null;
  const colors = props.theme.colors;
  return <SidebarRow
    {...props}
    target={{
      reference, label: agent.title?.trim() || t("untitledAgent"), title: agent.title,
      pinned: agent.pinned, canArchive: !agent.working,
    }}
    icon={<ProviderIcon provider={agent.provider} hostId={reference.hostId} size={15} color={colors.foregroundMuted} />}
    status={agent.status}
  />;
}

function SidebarRow({
  target, row, drag, active, selecting, checked, renaming, startAutomatic, theme, layout, open, toggle, showMenu, togglePin, newWorkspace, icon, status, labels, anchors,
}: RowProps & { target: MenuTarget; icon: ReactNode; status?: SessionStatus; labels?: readonly string[] }) {
  const { t } = useTranslation(messages);
  const { label, reference } = target;
  const { colors } = theme;
  const rowHeight = layout.compact ? 44 : 32;
  const disclosureWidth = layout.compact ? 40 : 32;
  const indent = reference.kind === "agent" ? disclosureWidth + 8 : reference.kind === "project" ? 4 : 0;
  const rowBackground = active || checked ? colors.surface2 : colors.surface0;
  const testID = "workspace-tree-" + reference.kind + "-" + reference.id;
  const projectRow = reference.kind === "project";
  const longPressed = useRef(false);
  const checkbox = selecting && reference.kind === "workspace";
  const webEvents = Platform.OS === "web" && !selecting ? {
    onContextMenu(event: ContextPress) {
      event.preventDefault();
      event.stopPropagation();
      const anchor = anchors.get(reference.key);
      if (anchor) showMenu(target, { anchor, point: clickPoint(event) });
    },
    onTouchStart() { longPressed.current = false; },
    onTouchEnd(event: { preventDefault(): void }) {
      if (longPressed.current) event.preventDefault();
    },
  } : {};
  function openMenu() {
    const anchor = anchors.get(reference.key);
    if (anchor) showMenu(target, { anchor });
  }
  const [hovered, setHovered] = useState(false);
  const grip = useRef<View>(null);
  const gripWidth = drag.start && Platform.OS === "web" && !layout.compact ? 16 : 0;
  const hoverEnabled = layout.platform === "web" && !layout.compact;
  const shortcuts = hoverEnabled && hovered && !selecting;
  const disclosure = <Icon name={row.expanded ? "ChevronDown" : "ChevronRight"} size={13} color={colors.foregroundMuted} />;

  return (
    <View
      ref={(node) => registerRow(node, reference.key)}
      testID={testID}
      {...webEvents}
      onPointerEnter={hoverEnabled ? (event) => {
        if (event.nativeEvent.pointerType === "mouse") setHovered(true);
      } : undefined}
      onPointerLeave={hoverEnabled ? () => setHovered(false) : undefined}
      style={{
        flexDirection: "row",
        alignItems: "center",
        paddingLeft: reference.kind === "agent" ? indent - gripWidth : indent,
        opacity: drag.dragging ? 0.55 : 1,
        minHeight: rowHeight,
        borderRadius: 6,
        backgroundColor: rowBackground,
      }}
    >
      {drag.marker && <View pointerEvents="none" style={{
        position: "absolute", [drag.marker]: 0, left: indent, right: 0, height: 2,
        backgroundColor: colors.accent, borderRadius: 1, zIndex: 1,
      }} />}
      {!!gripWidth && <View ref={grip} testID={testID + "-grip"}
        accessibilityLabel={t("dragRow", { name: label })}
        onPointerDown={(event) => {
          if (!grip.current || event.nativeEvent.button !== 0 || event.nativeEvent.pointerType === "touch") return;
          event.preventDefault();
          event.stopPropagation();
          drag.start?.(grip.current, event.nativeEvent.pointerId);
        }}
        style={{
          width: gripWidth, height: rowHeight, alignItems: "center", justifyContent: "center",
          opacity: hovered || drag.dragging ? 1 : 0.48,
          cursor: "pointer",
        }}>
        <Icon name="GripVertical" size={14} color={colors.foregroundMuted} />
      </View>}
      {reference.kind === "workspace" && (
        row.expandable
          ? <Pressable accessibilityRole="button" accessibilityLabel={t("disclosure", { name: label })}
              aria-expanded={row.expanded} testID={testID + "-toggle"}
              onPress={toggle} style={{
                width: disclosureWidth - gripWidth, height: rowHeight, paddingRight: ROW_ICON_GAP - ROW_CONTENT_PADDING,
                alignItems: "flex-end", justifyContent: "center",
              }}>
              {disclosure}
            </Pressable>
          : <View style={{ width: disclosureWidth - gripWidth }} />
      )}
      <Pressable
        accessibilityRole={checkbox ? "checkbox" : "button"}
        accessibilityLabel={labels?.length ? [label, ...labels].join(", ") : label}
        aria-checked={checkbox ? checked : undefined}
        disabled={selecting && reference.kind === "agent"}
        aria-expanded={projectRow ? row.expanded : undefined}
        aria-selected={projectRow || selecting ? undefined : active}
        testID={testID + "-open"}
        onPress={projectRow ? toggle : (event) => {
          const modifiers = event.nativeEvent as { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean };
          open(!!modifiers.shiftKey && !modifiers.ctrlKey && !modifiers.metaKey);
        }}
        onLongPress={selecting ? undefined : () => { longPressed.current = true; openMenu(); }}
        style={({ pressed }) => ({
          flex: 1, minWidth: 0, minHeight: rowHeight,
          alignItems: "center", flexDirection: "row", gap: ROW_ICON_GAP,
          paddingHorizontal: ROW_CONTENT_PADDING, borderRadius: 5,
          backgroundColor: pressed ? colors.surface2 : undefined,
        })}
      >
        {({ pressed }) => (
          <>
            {projectRow && (row.expandable ? disclosure : <View style={{ width: 13 }} />)}
            <View style={{ position: "relative", width: 16, height: 16, alignItems: "center", justifyContent: "center" }}>
              {checkbox ? <Icon name={checked ? "SquareCheck" : "Square"} size={16}
                color={checked ? colors.accent : colors.foregroundMuted} /> : icon}
              {status && status !== "done" && <StatusMark status={status} theme={theme}
                backgroundColor={pressed ? colors.surface2 : rowBackground} />}
            </View>
            <Text
              numberOfLines={1}
              style={{
                flex: 1, color: colors.foreground, fontSize: fontSize(theme, "sm", 13),
                fontWeight: projectRow || active ? "600" : "400",
              }}
            >
              {label}
            </Text>
            {!!labels?.length && <WorkspaceLabels labels={labels} hostId={reference.hostId} theme={theme} minimal={shortcuts || renaming} />}
            {renaming && <ActivityIndicator testID={testID + "-renaming"} size="small" color={colors.accent}
              accessibilityLiveRegion="polite" accessibilityLabel={t("renaming")} />}
            {target.pinned && !shortcuts && <Icon name="Pin" size={12} color={colors.foregroundMuted} />}
          </>
        )}
      </Pressable>
      {shortcuts && (reference.kind === "project" ? (
        <QuickButton label={t("newWorkspace")} icon="Plus" theme={theme}
          onPress={() => newWorkspace(reference)} testID={testID + "-quick-new"} />
      ) : (
        <>
          <QuickButton label={t(target.pinned ? "unpin" : "pin")} icon={target.pinned ? "PinOff" : "Pin"}
            theme={theme} onPress={() => togglePin(target)} testID={testID + "-quick-pin"} />
          <QuickButton label={t("rename")} icon="Pencil" theme={theme} disabled={renaming}
            onPress={() => showMenu(target, "manual")} testID={testID + "-quick-rename"} />
          <QuickButton label={t("aiRename")} icon="Sparkles" theme={theme} disabled={renaming}
            onPress={() => startAutomatic(target)} testID={testID + "-quick-ai-rename"} />
          {target.canArchive && <QuickButton label={t("archive")} icon="Archive" theme={theme}
            onPress={() => showMenu(target, "archive")} testID={testID + "-quick-archive"} />}
        </>
      ))}
      {!selecting && <Pressable
        ref={(button) => {
          if (button) anchors.set(reference.key, button);
          else anchors.delete(reference.key);
        }}
        accessibilityRole="button"
        accessibilityLabel={t("menu", { name: label })}
        testID={testID + "-menu"}
        onPress={openMenu}
        style={({ pressed }) => ({
          width: rowHeight, height: rowHeight, alignItems: "center", justifyContent: "center",
          borderRadius: 5, backgroundColor: pressed ? colors.surface2 : undefined,
        })}
      >
        <Icon name="EllipsisVertical" size={16} color={colors.foregroundMuted} />
      </Pressable>}
    </View>
  );
}

function QuickButton({ label, icon, theme, onPress, testID, disabled }: {
  label: string;
  icon: string;
  theme: PluginSidebarViewProps["theme"];
  onPress(): void;
  testID: string;
  disabled?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} testID={testID} onPress={onPress}
    disabled={disabled} aria-disabled={disabled}
    style={({ pressed }) => ({
      width: 25, height: 28, alignItems: "center", justifyContent: "center", borderRadius: 4,
      opacity: disabled ? 0.4 : 1,
      backgroundColor: pressed ? theme.colors.surface2 : undefined,
    })}>
    <Icon name={icon} size={14} color={theme.colors.foregroundMuted} />
  </Pressable>;
}
