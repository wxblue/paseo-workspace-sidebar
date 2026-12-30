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
import { Icon, ProviderIcon, useToast } from "@getpaseo/plugin/client/ui";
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
import { summarizeTasks, isAgentActive, isWorking, sessionStatus, type SessionStatus } from "./status";
import { StatusMark } from "./status-mark";
import { fontSize } from "./theme";
import { hostBackground, HostColorPicker, hostColors, selectedColor } from "./host-colors";
import { Catalog, labelPreferences, WorkspaceLabels } from "./label-display";
import { migrateFilters, type HostLabelChange } from "./labels";
import { watchLabels, type LabelCatalog } from "../shared/labels";
import { ClickPoint, CompactLayout, type Point } from "./popover";
import { groupRefs, hostKey, visibleRows, withHostHeaders, workspaceLabel, type HostHeader, type TreeData, type TreeRow } from "./tree";
import { includeTarget, projectKey, sortProjects, withUngrouped, type RowRef } from "./tree";
import { useExpansion } from "./expansion";
import { GitStat, type DiffStat } from "./git-stat";
import { PositionedList, type Locate } from "./positioned-list";
import { activityTimes, compareChildren, defaultOrder, projectSortPreferences, type SortOptions } from "./project-sort";
import { useCompletedTurns, useSessionPrompts } from "./activity";

type RowProps = Pick<PluginSidebarViewProps, "theme" | "layout"> & {
  row: TreeRow;
  anchors: Map<string, View>;
  active: boolean;
  flash: boolean;
  count?: number;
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
  const sortSettings = useSettings(projectSortPreferences);
  const order = sortSettings.status === "ready" ? sortSettings.values : defaultOrder;
  const recent = Object.values(order).includes("recent");
  const turns = useCompletedTurns(recent);
  const prompts = useSessionPrompts(order.session === "recent", hosts);
  const activityWorkspaces = useWorkspaces({
    where: workspace => recent && !workspace.background,
    groupBy: workspace => JSON.stringify([projectKey(workspace), workspace.lastPromptAt]),
  });
  const sessionGroups = useAgents({
    where: agent => !agent.background,
    groupBy: agent => JSON.stringify([agent.workspace.key, sessionStatus(agent)]),
  });
  const times = useMemo(() => {
    const children = new Map<string, AgentRef[]>();
    for (const { key, items } of sessionGroups) {
      const [workspace] = JSON.parse(key) as [string];
      const refs = children.get(workspace) ?? [];
      refs.push(...items);
      children.set(workspace, refs);
    }
    return activityTimes(activityWorkspaces, children, turns, prompts);
  }, [activityWorkspaces, sessionGroups, turns, prompts]);
  const workspaceGroups = useWorkspaces({
    where: workspace => !workspace.background,
    groupBy: projectKey,
    orderBy: (a, b) => compareChildren(order.workspace, a, b, w => w.pinnedAt, w => workspaceLabel(w).label, times.folders),
  });
  const untitled = t("untitledAgent");
  const agentGroups = useAgents({
    where: agent => !agent.background,
    groupBy: agent => agent.workspace.key,
    orderBy: (a, b) => compareChildren(order.session, a, b, agent => sessionPin(agent.metadata),
      agent => agent.title?.trim() || untitled, times.sessions),
  });
  const activeGroups = useAgents({
    where: isAgentActive,
    groupBy: (agent) => agent.workspace.key,
  });
  const indicators = useWorkspaces({
    where: workspace => !workspace.background && workspace.indicator !== "done",
    groupBy: workspace => workspace.indicator,
  });
  const workspaces = useMemo(() => groupRefs(workspaceGroups), [workspaceGroups]);
  const agents = useMemo(() => groupRefs(agentGroups), [agentGroups]);
  const orderedProjects = useMemo(() => withUngrouped(sortProjects(projects, order.order, times.projects), workspaces),
    [projects, order.order, times.projects, workspaces]);
  const summary = useMemo(() => summarizeTasks(workspaces, sessionGroups, indicators), [workspaces, sessionGroups, indicators]);
  const busyWorkspaces = useMemo(() => new Set(activeGroups.map(({ key }) => key)), [activeGroups]);
  const tree = useMemo(() => ({ projects: orderedProjects, workspaces, agents }), [orderedProjects, workspaces, agents]);
  const current = active.agent ?? active.workspace;
  const expansion = useExpansion(layout.compact);
  const [revealed, setRevealed] = useState(new Set<string>());
  const [location, setLocation] = useState<(Locate & { restore: string[] }) | null>(null);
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
  function isRenaming(ref: RowRef) {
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
  function reveal(ref: AgentRef | WorkspaceRef, manual: boolean) {
    const key = ref.kind === "workspace" ? ref.key : agentGroups.find(group =>
      group.items.some(item => item.key === ref.key))?.key;
    const project = workspaceGroups.find(group => group.items.some(item => item.key === key))?.key;
    if (!project || !key) return;
    const path = [hostKey(ref.hostId), project, key];
    // A new selection must stay visible when the search is cleared. Locating
    // the existing selection inside a filter is only a temporary preview.
    if (!filtering || !manual || current?.key !== ref.key) setRevealed(previous => new Set([...previous, ...path]));
    setCollapsedResults(previous => new Set([...previous].filter(item => !path.includes(item))));
    const restore = manual && filtering
      ? [...new Set([...(location?.restore ?? []), ...path.filter(key => collapsedResults.has(key))])]
      : [];
    setLocation({ key: ref.key, manual, path, restore });
  }
  const lastCurrent = useRef<string | null>(null);
  const activeParent = active.agent ? agentGroups.find(group => group.items.some(r => r.key === active.agent?.key))?.key
    : active.workspace?.key;
  const activeGroup = workspaceGroups.find(group => group.items.some(w => w.key === activeParent))?.key;
  useEffect(() => {
    if (!current) { lastCurrent.current = null; setLocation(null); return; }
    if (!activeGroup || !expansion.ready) return;
    const identity = JSON.stringify([current.key, activeGroup, activeParent]);
    if (lastCurrent.current === identity) return;
    const restoring = !lastCurrent.current && expansion.savedActive === current.key;
    lastCurrent.current = identity;
    if (restoring) return;
    if (location?.manual && location.key === current.key) return;
    reveal(current, false);
  }, [current, activeGroup, activeParent, expansion.ready, expansion.savedActive]);

  function setExpanded(open: boolean) {
    const groups = [...hosts.map(h => hostKey(h.serverId)), ...orderedProjects.map(p => p.key)];
    const folders = [...workspaces.values()].flat().map(w => w.key);
    setLocation(null);
    if (filtering) {
      setCollapsedResults(new Set(open ? [] : [...groups, ...folders]));
    } else {
      setRevealed(new Set());
      expansion.change({ keys: groups, group: "closed", include: !open },
        { keys: folders, group: "opened", include: open }, { active: open ? "" : current?.key ?? "" });
    }
  }

  function updateSearch(value: string) {
    setLocation(null);
    setSearch(value);
    setCollapsedResults(new Set());
  }

  async function setOrder(next: SortOptions) {
    if (sortSettings.status !== "ready" || sortSettings.saving) return;
    if (!await sortSettings.save(next, sortSettings.revision)) {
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
    setLocation(null);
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

  function renderList(filtered: TreeData) {
    const data = filtering && location?.manual ? includeTarget(tree, filtered, location.key, location.path) : filtered;
    const outside = data !== filtered;
    const temporary = filtering;
    const closed = new Set([...expansion.closed].filter(key => !revealed.has(key)));
    const opened = new Set([...expansion.opened, ...revealed]);
    const collapsed = temporary ? collapsedResults : closed;
    function toggleGroup(key: string, workspace = false) {
      if (temporary) {
        setCollapsedResults(current => setMembership(current, key, !current.has(key)));
        return;
      }
      setRevealed(current => setMembership(current, key, false));
      const opening = workspace ? !opened.has(key) : closed.has(key);
      const edit = { keys: [key], group: workspace ? "opened" as const : "closed" as const,
        include: workspace ? opening : !opening };
      // Only an explicit collapse on the current path suppresses auto-reveal
      // after reload. Git visibility and edits in other branches are unrelated.
      const path = current && [hostKey(current.hostId), activeGroup, ...(active.agent ? [activeParent] : [])];
      if (current && path?.includes(key)) {
        const hidden = path.some(parent => parent && parent !== key
          && (parent === activeParent ? !opened.has(parent) : closed.has(parent)));
        expansion.change(edit, { active: !opening || hidden ? current.key : "" });
      } else expansion.change(edit);
    }
    const rows = withHostHeaders(visibleRows(
      data.projects, data.workspaces, data.agents, closed, opened,
      temporary ? collapsedResults : undefined,
    ), hosts, collapsed);
    const visible = rows.flatMap(row => "ref" in row && row.ref.kind === "workspace" ? [row.ref] : []);
    return <>
      {outside && <Pressable accessibilityRole="button" testID="workspace-restore-filters" onPress={() => {
        setCollapsedResults(previous => new Set([...previous, ...(location?.restore ?? [])]));
        setLocation(null);
      }}
        style={{ padding: 8, backgroundColor: theme.colors.surface1 }}>
        <Text style={{ fontSize: fontSize(theme, "sm", 13), color: theme.colors.accent }}>{t("hiddenTarget")} · {t("restoreFilters")}</Text>
      </Pressable>}
      <PositionedList data={rows} compact={layout.compact} request={location}
        empty={<Text style={{ margin: 12, color: theme.colors.foregroundMuted }}>
          {t(filtering ? "noMatches" : "emptyProjects")}
        </Text>}
        renderRow={(row, flash) => {
          if (!("ref" in row)) {
            return <HostRow host={row} theme={theme} compact={layout.compact}
              backgroundColor={hostBackground(theme, selectedColor(colors, row.hostId))}
              openColors={(anchor, point) => setColorTarget({ host: row, anchor, point })}
              status={row.expanded ? undefined : summary.groups.get(row.key)?.status} count={summary.groups.get(row.key)?.count} toggle={() => toggleGroup(row.key)} />;
          }
          const reference = row.ref;
          const group = !row.expanded ? summary.groups.get(reference.key) : undefined;
          if (reference.kind === "ungrouped") return <Pressable accessibilityRole="button"
            testID={"workspace-tree-ungrouped-" + reference.hostId} aria-expanded={row.expanded}
            onPress={() => toggleGroup(reference.key)}
            style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 7, gap: 6, minHeight: layout.compact ? 44 : 32 }}>
            <Icon name={row.expanded ? "ChevronDown" : "ChevronRight"} size={13} color={theme.colors.foregroundMuted} />
            <View style={{ width: 16, height: 16 }}>
              <Icon name="Folder" size={16} color={theme.colors.foregroundMuted} />
              {group && group.status !== "done" && <StatusMark status={group.status} count={group.count}
                theme={theme} backgroundColor={theme.colors.surface0} />}
            </View>
            <Text style={{ fontWeight: "600", fontSize: fontSize(theme, "sm", 13), color: theme.colors.foreground }}>{t("ungrouped")}</Text>
          </Pressable>;
          const props: RowProps = {
            row, theme, layout, anchors, flash, count: group?.count,
            active: !selection && reference.key === current?.key,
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
                if (!temporary) setRevealed(keys => setMembership(keys, reference.key, true));
                setCollapsedResults((current) => setMembership(current, reference.key, false));
                navigation.openWorkspace(reference);
              }
              if (reference.kind === "agent") navigation.openAgent(reference);
            },
            toggle: () => toggleGroup(reference.key, reference.kind === "workspace"),
            showMenu: (target, stage) => setMenu({ target, stage }),
            togglePin: (target) => { void togglePin(target); },
            newWorkspace: navigation.openProject,
          };
          switch (reference.kind) {
            case "project": return <ProjectRow {...props} reference={reference}
              status={group?.status} />;
            case "workspace": return <WorkspaceRow {...props} reference={reference} showLabels={showLabels} showGit={expansion.showGit} groupStatus={group?.status}
              working={busyWorkspaces.has(reference.key)} />;
            case "agent": return <AgentRow {...props} reference={reference} />;
          }
        }}
      />
    </>;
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
        order={order} setOrder={next => void setOrder(next)} setExpanded={setExpanded}
        showGit={expansion.showGit} toggleGit={() => expansion.change({ git: !expansion.showGit })}
        summary={summary} openTask={selection ? undefined : agent => { reveal(agent, true); navigation.openAgent(agent); }}
        locate={current ? () => reveal(current, true) : undefined} />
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

function HostRow({ host, theme, compact, status, count, toggle, backgroundColor, openColors }: {
  host: HostHeader;
  theme: PluginSidebarViewProps["theme"];
  compact: boolean;
  backgroundColor: string;
  openColors(anchor: View, point?: Point): void;
  status?: SessionStatus;
  count?: number;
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
        {status && status !== "done" && <StatusMark status={status} theme={theme} count={count} backgroundColor={backgroundColor} />}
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

function WorkspaceRow({ reference, working, showLabels, showGit, groupStatus, ...props }: RowProps & {
  reference: WorkspaceRef;
  working: boolean;
  showLabels: boolean;
  showGit: boolean;
  groupStatus?: SessionStatus;
}) {
  const workspace = useWorkspace(reference, ({ directory, name, branch, title, pinnedAt, archivingAt, indicator, labels, diffStat, projectKind }) => ({
    directory, name, branch, title, pinnedAt, archivingAt, indicator, labels, diff: showGit && (branch || projectKind === "git") ? diffStat : null,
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
    diff={workspace.diff}
    status={props.row.expanded ? undefined : groupStatus ?? workspace.indicator}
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
  target, row, active, selecting, checked, renaming, startAutomatic, theme, layout, open, toggle, showMenu, togglePin, newWorkspace, icon, status, labels, anchors, count, flash, diff,
}: RowProps & { target: MenuTarget; icon: ReactNode; status?: SessionStatus; labels?: readonly string[]; diff?: DiffStat | null }) {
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
  const hoverEnabled = layout.platform === "web" && !layout.compact;
  const shortcuts = hoverEnabled && hovered && !selecting;
  const disclosure = <Icon name={row.expanded ? "ChevronDown" : "ChevronRight"} size={13} color={colors.foregroundMuted} />;

  return (
    <View
      testID={testID}
      {...webEvents}
      onPointerEnter={hoverEnabled ? (event) => {
        if (event.nativeEvent.pointerType === "mouse") setHovered(true);
      } : undefined}
      onPointerLeave={hoverEnabled ? () => setHovered(false) : undefined}
      style={{
        flexDirection: "row",
        alignItems: "center",
        paddingLeft: indent,
        minHeight: rowHeight,
        borderRadius: 6,
        backgroundColor: rowBackground,
      }}
    >
      {flash && <View testID="workspace-location-flash" pointerEvents="none" style={{
        position: "absolute", top: 0, bottom: 0, left: 0, right: 0, borderColor: colors.accent, borderWidth: 1, borderRadius: 6,
      }} />}
      {reference.kind === "workspace" && (
        row.expandable
          ? <Pressable accessibilityRole="button" accessibilityLabel={t("disclosure", { name: label })}
              aria-expanded={row.expanded} testID={testID + "-toggle"}
              onPress={toggle} style={{
                width: disclosureWidth, height: rowHeight, paddingRight: ROW_ICON_GAP - ROW_CONTENT_PADDING,
                alignItems: "flex-end", justifyContent: "center",
              }}>
              {disclosure}
            </Pressable>
          : <View style={{ width: disclosureWidth }} />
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
              {status && status !== "done" && <StatusMark status={status} theme={theme} count={count}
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
            {diff && !shortcuts && !renaming && <GitStat diff={diff} theme={theme} />}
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
