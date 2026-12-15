import {
  useAgent,
  useAgents,
  useHosts,
  usePaseo,
  useProject,
  useProjects,
  useSettings,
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
import { useDeferredValue, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { RowMenu, type MenuStage, type MenuTarget } from "./menu";
import { messages } from "./messages";
import { EMPTY_FILTERS, filterTree, type SidebarFilters } from "./filter";
import { FilterResults } from "./filter-results";
import { SidebarToolbar } from "./toolbar";
import { aggregateGroupStatuses, isAgentActive, isWorking, sessionStatus, type SessionStatus } from "./status";
import { StatusMark } from "./status-mark";
import { fontSize } from "./theme";
import { hostBackground, HostColorPicker, hostColors, selectedColor } from "./host-colors";
import { groupRefs, hostKey, visibleRows, withHostHeaders, workspaceLabel, type HostHeader, type TreeData, type TreeRow } from "./tree";

type RowProps = Pick<PluginSidebarViewProps, "theme" | "layout"> & {
  row: TreeRow;
  active: boolean;
  open(): void;
  toggle(): void;
  showMenu(target: MenuTarget, stage: MenuStage): void;
  togglePin(target: MenuTarget): void;
  newWorkspace(reference: ProjectRef): void;
};

const noAgents: readonly AgentRef[] = [];
const ROW_CONTENT_PADDING = 3;
const ROW_ICON_GAP = 6;
const SESSION_PIN = "paseo-workspace-sidebar.pinnedAt";
const EMPTY_INDEX = { projectText: new Map(), workspaceText: new Map(), session: new Map() };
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

export function Sidebar({ active, navigation, theme, layout }: PluginSidebarViewProps) {
  const { t } = useTranslation(messages);
  const paseo = usePaseo();
  const toast = useToast();
  const hosts = useHosts();
  const colors = useSettings(hostColors);
  const [colorTarget, setColorTarget] = useState<HostHeader | null>(null);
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
  const workspaces = useMemo(() => groupRefs(workspaceGroups), [workspaceGroups]);
  const groupStatuses = useMemo(() => aggregateGroupStatuses(activityGroups), [activityGroups]);
  const agents = useMemo(() => groupRefs(agentGroups), [agentGroups]);
  const busyWorkspaces = useMemo(() => new Set(activeGroups.map(({ key }) => key)), [activeGroups]);
  const tree = useMemo(() => ({ projects, workspaces, agents }), [projects, workspaces, agents]);
  const [closedGroups, setClosedGroups] = useState(new Set<string>());
  const [openWorkspaces, setOpenWorkspaces] = useState(new Set<string>());
  const [collapsedResults, setCollapsedResults] = useState(new Set<string>());
  const [search, setSearch] = useState("");
  const query = useDeferredValue(search.trim());
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [menu, setMenu] = useState<{ target: MenuTarget; stage: MenuStage } | null>(null);
  const pinning = useRef(new Set<string>());
  const expandResults = query.length > 0 || filters.providers.length > 0 || filters.statuses.length > 0;
  const filtering = expandResults || filters.hosts.length > 0 || filters.projects.length > 0;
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

  function updateFilters(value: SidebarFilters) {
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
    const rows = visibleRows(
      data.projects, data.workspaces, data.agents, closedGroups, openWorkspaces,
      expandResults ? collapsedResults : undefined,
    );
    return (
      <FlatList
        data={withHostHeaders(rows, hosts, collapsed)}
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
              openColors={() => setColorTarget(row)}
              status={row.expanded ? undefined : groupStatuses.get(row.key)} toggle={() => toggleGroup(row.key)} />;
          }
          const reference = row.ref;
          const props: RowProps = {
            row, theme, layout,
            active: reference.key === (activeAgentKey ?? activeWorkspaceKey),
            open: () => {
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
            case "workspace": return <WorkspaceRow {...props} reference={reference} working={busyWorkspaces.has(reference.key)} />;
            case "agent": return <AgentRow {...props} reference={reference} />;
          }
        }}
      />
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }} testID="workspace-sidebar-tree">
      <SidebarToolbar theme={theme} compact={layout.compact} query={search} setQuery={updateSearch}
        hosts={hosts} projects={projects} filters={filters} setFilters={updateFilters} />
      {expandResults
        ? <FilterResults data={tree} query={query} filters={filters} hosts={hosts}>{renderList}</FilterResults>
        : renderList(filtering ? filterTree(tree, filters, "", EMPTY_INDEX) : tree)}
      {colorTarget && <HostColorPicker host={colorTarget} settings={colors} theme={theme} close={() => setColorTarget(null)} />}
      {menu && (
        <RowMenu
          key={menu.target.reference.key}
          target={menu.target}
          initialStage={menu.stage}
          compact={layout.compact}
          theme={theme}
          workspaceAgents={menu.target.reference.kind === "workspace" ? agents.get(menu.target.reference.key) ?? noAgents : noAgents}
          onClose={() => setMenu(null)}
          togglePin={togglePin}
          openProject={navigation.openProject}
        />
      )}
    </View>
  );
}

function HostRow({ host, theme, compact, status, toggle, backgroundColor, openColors }: {
  host: HostHeader;
  theme: PluginSidebarViewProps["theme"];
  compact: boolean;
  backgroundColor: string;
  openColors(): void;
  status?: SessionStatus;
  toggle(): void;
}) {
  const { colors } = theme;
  const { t } = useTranslation(messages);
  const longPressed = useRef(false);
  const webEvents = Platform.OS === "web" ? {
    onContextMenu(event: { preventDefault(): void; stopPropagation(): void }) {
      event.preventDefault();
      event.stopPropagation();
      openColors();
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
      accessibilityRole="button"
      accessibilityLabel={host.label}
      aria-expanded={host.expanded}
      accessibilityHint={t("hostColorHint")}
      onLongPress={() => {
        longPressed.current = true;
        openColors();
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
  const name = useProject(reference, (project) => project.displayName);
  if (!name) return null;
  const icon = ProjectIcon ? <ProjectIcon project={reference} displayName={name} size={16} />
    : <Icon name="FolderGit2" size={16} color={props.theme.colors.foregroundMuted} />;
  return <SidebarRow
    {...props}
    target={{ reference, label: name, title: null }}
    icon={icon}
    status={status}
  />;
}

function WorkspaceRow({ reference, working, ...props }: RowProps & {
  reference: WorkspaceRef;
  working: boolean;
}) {
  const workspace = useWorkspace(reference, ({ directory, name, branch, title, pinnedAt, archivingAt, indicator }) => ({
    directory, name, branch, title, pinnedAt, archivingAt, indicator,
  }));
  if (!workspace) return null;
  const { base, label } = workspaceLabel(workspace);
  return <SidebarRow
    {...props}
    target={{
      reference, label, title: workspace.title, placeholder: base, pinned: workspace.pinnedAt !== null,
      canArchive: !working && !workspace.archivingAt && !isWorking(workspace.indicator),
    }}
    icon={<Icon name={workspace.branch ? "GitBranch" : "Folder"} size={16} color={props.theme.colors.foregroundMuted} />}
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
  target, row, active, theme, layout, open, toggle, showMenu, togglePin, newWorkspace, icon, status,
}: RowProps & { target: MenuTarget; icon: ReactNode; status?: SessionStatus }) {
  const { t } = useTranslation(messages);
  const { label, reference } = target;
  const { colors } = theme;
  const rowHeight = layout.compact ? 44 : 32;
  const disclosureWidth = layout.compact ? 40 : 32;
  const indent = reference.kind === "agent" ? disclosureWidth + 8 : reference.kind === "project" ? 4 : 0;
  const rowBackground = active ? colors.surface2 : colors.surface0;
  const testID = "workspace-tree-" + reference.kind + "-" + reference.id;
  const projectRow = reference.kind === "project";
  const menuButton = useRef<View>(null);
  function openMenu() {
    if (menuButton.current) showMenu(target, { anchor: menuButton.current });
  }
  const [hovered, setHovered] = useState(false);
  const hoverEnabled = layout.platform === "web" && !layout.compact;
  const shortcuts = hoverEnabled && hovered;
  const disclosure = <Icon name={row.expanded ? "ChevronDown" : "ChevronRight"} size={13} color={colors.foregroundMuted} />;

  return (
    <View
      testID={testID}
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
        accessibilityRole="button"
        accessibilityLabel={label}
        aria-expanded={projectRow ? row.expanded : undefined}
        aria-selected={projectRow ? undefined : active}
        testID={testID + "-open"}
        onPress={projectRow ? toggle : open}
        onLongPress={openMenu}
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
              {icon}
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
          <QuickButton label={t("rename")} icon="Pencil" theme={theme}
            onPress={() => showMenu(target, "manual")} testID={testID + "-quick-rename"} />
          <QuickButton label={t("aiRename")} icon="Sparkles" theme={theme}
            onPress={() => showMenu(target, "ai")} testID={testID + "-quick-ai-rename"} />
          {target.canArchive && <QuickButton label={t("archive")} icon="Archive" theme={theme}
            onPress={() => showMenu(target, "archive")} testID={testID + "-quick-archive"} />}
        </>
      ))}
      <Pressable
        ref={menuButton}
        accessibilityRole="button"
        accessibilityLabel={t("menu", { name: label })}
        testID={testID + "-menu"}
        onPress={openMenu}
        style={({ pressed }) => ({
          width: rowHeight, height: rowHeight, alignItems: "center", justifyContent: "center",
          borderRadius: 5, backgroundColor: pressed ? colors.surface2 : undefined,
        })}
      >
        <Icon name="Ellipsis" size={16} color={colors.foregroundMuted} />
      </Pressable>
    </View>
  );
}

function QuickButton({ label, icon, theme, onPress, testID }: {
  label: string;
  icon: string;
  theme: PluginSidebarViewProps["theme"];
  onPress(): void;
  testID: string;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} testID={testID} onPress={onPress}
    style={({ pressed }) => ({
      width: 25, height: 28, alignItems: "center", justifyContent: "center", borderRadius: 4,
      backgroundColor: pressed ? theme.colors.surface2 : undefined,
    })}>
    <Icon name={icon} size={14} color={theme.colors.foregroundMuted} />
  </Pressable>;
}
