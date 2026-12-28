import { useAgent, useAgents, useHosts, usePaseo, useProject, useRpc, useTranslation, useWorkspace, useWorkspaces, type AgentRef, type PluginSidebarViewProps, type ProjectRef, type WorkspaceRef } from "@getpaseo/plugin/client";
import { copyText, Icon, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { Popover, useCompact, type Point } from "./popover";
import { useMutation } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { MAX_TITLE_LENGTH, renameTitle, type TitleFailure } from "../shared/titles";
import { messages } from "./messages";
import { isAgentActive, isWorking } from "./status";
import { fontSize } from "./theme";
import { groupRefs, workspaceLabel, type RowRef } from "./tree";
import type { FailedRename } from "./rename-tasks";
import { ContextMenu, type MenuItem } from "./context-menu";
import { LabelMenu } from "./label-menu";
import { removeProject, sameMembers } from "../shared/projects";
import type { MoveActions } from "./use-row-order";

type Theme = PluginSidebarViewProps["theme"];
export type MenuStage = { anchor: View; point?: Point } | "manual" | "archive" | "choose" | "remove";
type Request = { kind: "manual"; title: string | null } | { kind: "archive" };

export interface MenuTarget {
  reference: RowRef;
  label: string;
  title: string | null;
  placeholder?: string;
  path?: string;
  branch?: string | null;
  pinned?: boolean;
  canArchive?: boolean;
}

function useArchiveAvailability(reference: RowRef) {
  const workspaceReady = useWorkspace(reference.kind === "workspace" ? reference : "", (workspace) =>
    !workspace.archivingAt && !isWorking(workspace.indicator));
  const agentExists = useAgent(reference.kind === "agent" ? reference : "", () => true);
  const groups = useAgents({
    hosts: [reference.hostId],
    where: (agent) => reference.kind === "agent"
      || (reference.kind === "workspace" && agent.workspace.key === reference.key && isAgentActive(agent)),
    groupBy: (agent) => {
      const keys = agent.parentAgent ? [agent.parentAgent.key] : [];
      if (isAgentActive(agent)) keys.push("active");
      return keys;
    },
  });
  const byParent = groupRefs(groups);
  const active = new Set(byParent.get("active")?.map((agent) => agent.key));
  if (reference.kind === "workspace") return workspaceReady === true && active.size === 0;
  if (!agentExists || reference.kind !== "agent") return false;

  const subtree = new Set([reference.key]);
  for (const key of subtree) {
    if (active.has(key)) return false;
    for (const child of byParent.get(key) ?? []) subtree.add(child.key);
  }
  return true;
}

export function RowMenu({
  target, moves, initialStage, compact, theme, workspaceAgents, onClose, togglePin, openProject, onSelect, renaming, startAutomatic, anchor,
}: {
  moves?: MoveActions;
  anchor: View | null;
  target: MenuTarget;
  initialStage: MenuStage;
  compact: boolean;
  theme: Theme;
  workspaceAgents: readonly AgentRef[];
  renaming: boolean;
  startAutomatic(target: MenuTarget, sourceId?: string): void;
  onClose(): void;
  onSelect(reference: WorkspaceRef): void;
  togglePin(target: MenuTarget): Promise<void>;
  openProject: PluginSidebarViewProps["navigation"]["openProject"];
}) {
  const { t } = useTranslation(messages);
  const toast = useToast();
  const paseo = usePaseo();
  const rename = useRpc(renameTitle);
  const [stage, setStage] = useState<MenuStage>(initialStage);
  const [draft, setDraft] = useState(target.title ?? "");
  const [source, setSource] = useState<AgentRef | null>(null);
  const [error, setError] = useState<TitleFailure["error"] | "archiveFailed" | null>(null);
  const locked = useRef(false);
  const { reference } = target;
  const { colors } = theme;
  const canArchive = useArchiveAvailability(reference);
  const canArchiveNow = useRef(canArchive);
  canArchiveNow.current = canArchive;

  const mutation = useMutation({
    retry: false,
    mutationFn: async (action: Request) => {
      if (reference.kind === "project") return { ok: false as const, error: "unavailable" as const };
      if (action.kind === "archive") {
        const blocked = { ok: false as const, error: "archiveFailed" as const };
        if (!canArchiveNow.current) return blocked;
        if (reference.kind === "workspace") {
          const handle = paseo.workspaces.ref(reference);
          const workspace = await handle.refresh();
          if (!workspace || workspace.archivingAt || isWorking(workspace.status) || !canArchiveNow.current) return blocked;
          const result = await handle.archive();
          if (result.error) return blocked;
        } else {
          const handle = paseo.agents.ref(reference);
          const agent = (await handle.refresh())?.agent;
          if (!agent || agent.archivedAt || isAgentActive(agent) || !canArchiveNow.current) return blocked;
          await handle.archive();
        }
        return { ok: true as const };
      }
      const input = {
        hostId: reference.hostId,
        target: { kind: reference.kind, id: reference.id },
        expectedTitle: target.title,
      };
      return rename({ ...input, title: action.title });
    },
    onSuccess(result, action) {
      if (result.ok) {
        onClose();
        toast.show(t(action.kind === "archive" ? "archived" : "saved"), { variant: "success" });
      } else {
        setError(result.error);
      }
    },
    onError: (_error, action) => setError(action.kind === "archive" ? "archiveFailed" : "saveFailed"),
    onSettled: () => { locked.current = false; },
  });

  const { mutate } = mutation;
  function submit(action: Request) {
    if (locked.current || (action.kind === "manual" && renaming)) return;
    locked.current = true;
    setError(null);
    mutate(action);
  }

  const close = () => { if (!locked.current) onClose(); };
  const saveManual = () => {
    if (reference.kind === "workspace" || draft.trim()) {
      submit({ kind: "manual", title: draft.trim() || null });
    }
  };
  if (typeof stage === "object") {
    const items: MenuItem[] = [];
    function addCopy(name: string, value: string | undefined | null, testID: string) {
      if (!value?.trim()) return;
      items.push({ name, icon: "Copy", testID, async onPress() {
        onClose();
        try {
          await copyText(value);
          toast.show(t("copied"), { variant: "success" });
        } catch {
          toast.error(t("copyFailed"));
        }
      } });
    }
    addCopy(t("copyPath"), target.path, "workspace-tree-copy-path");
    addCopy(t("copyBranch"), target.branch, "workspace-tree-copy-branch");
    if (reference.kind === "project") {
      items.push({ name: t("newWorkspace"), icon: "FolderPlus", onPress: () => { onClose(); openProject(reference); } });
      items.push({ name: t("removeProject"), icon: "FolderMinus", divider: true, destructive: true,
        testID: "workspace-tree-remove-project", onPress: () => setStage("remove") });
    } else {
      const pin = { name: t(target.pinned ? "unpin" : "pin"), icon: target.pinned ? "PinOff" : "Pin",
        onPress: () => { onClose(); void togglePin(target); } };
      if (reference.kind === "agent") items.push(pin);
      items.push(
        { name: t(reference.kind === "workspace" ? "renameWorkspace" : "rename"), icon: "Pencil",
          testID: "workspace-tree-rename", disabled: renaming, onPress: () => setStage("manual") },
        { name: t("aiRename"), icon: "Sparkles", testID: "workspace-tree-ai-rename", disabled: renaming,
          onPress: () => startAutomatic(target) },
      );
      if (reference.kind === "workspace") {
        items.push(pin,
          { name: t("labels"), icon: "Tag", testID: "workspace-tree-labels",
            submenu: (back) => <LabelMenu reference={reference} theme={theme} compact={compact} back={back} /> },
          { name: t("select"), icon: "SquareCheckBig", testID: "workspace-tree-select",
            onPress: () => { onClose(); onSelect(reference); } },
        );
      }
      if (moves?.up || moves?.down || moves?.reset) {
        let divider = true;
        for (const [action, title, icon] of [
          [moves.up, "moveUp", "ArrowUp"], [moves.down, "moveDown", "ArrowDown"],
          [moves.reset, "resetOrder", "RotateCcw"],
        ] as const) {
          if (!action) continue;
          items.push({ name: t(title), icon, divider, testID: "workspace-tree-" + title,
            onPress: () => { onClose(); action(); } });
          divider = false;
        }
      }
      if (canArchive) items.push({ name: t("archive"), icon: "Archive", divider: true, onPress: () => setStage("archive") });
    }
    return <ContextMenu anchor={stage.anchor} label={t("menu", { name: target.label })}
      theme={theme} compact={compact} onClose={onClose} items={items} />;
  }
  if (reference.kind === "project") {
    return <RemoveProject reference={reference} target={target} theme={theme} anchor={anchor} onClose={onClose} />;
  }
  const title = stage === "archive" ? t(reference.kind === "workspace" ? "archiveWorkspace" : "archiveAgent")
    : t(reference.kind === "workspace" ? "renameWorkspace" : "renameAgent");

  return (
    <Popover title={title} anchor={anchor} theme={theme} onClose={close}>
        {stage === "archive" && (
          <>
            <Text style={{ fontSize: fontSize(theme, "sm", 13), color: colors.foreground }}>
              {t(reference.kind === "workspace" ? "archiveWorkspacePrompt" : "archiveAgentPrompt", { name: target.label })}
            </Text>
            {!canArchive && <Text accessibilityRole="alert" style={{ fontSize: fontSize(theme, "sm", 13), color: colors.statusWarning }}>{t("archiveUnavailable")}</Text>}
          </>
        )}
        {stage === "manual" && (
          <>
            <TextInput
              autoFocus
              accessibilityLabel={t(reference.kind === "workspace" ? "workspaceTitle" : "agentTitle")}
              testID="workspace-tree-title-input"
              value={draft}
              onChangeText={setDraft}
              onSubmitEditing={saveManual}
              editable={!mutation.isPending && !renaming}
              placeholder={target.placeholder}
              placeholderTextColor={colors.foregroundMuted}
              maxLength={MAX_TITLE_LENGTH}
              returnKeyType="done"
              style={{
                paddingVertical: compact ? 9 : 6, paddingHorizontal: 8, color: colors.foreground, borderRadius: 5, borderWidth: 1,
                borderColor: colors.border, backgroundColor: colors.surface0, fontSize: fontSize(theme, "sm", 13),
              }}
            />
            {reference.kind === "workspace" && <Text style={{ fontSize: fontSize(theme, "sm", 13), color: colors.foregroundMuted }}>{t("clearHint")}</Text>}
          </>
        )}
        {stage === "choose" && (
          <>
            <Text style={{ fontSize: fontSize(theme, "sm", 13), color: colors.foreground }}>{t("source")}</Text>
            {workspaceAgents.map((agent) => <SourceRow key={agent.key} agent={agent} theme={theme}
              selected={source?.key === agent.key} onSelect={() => setSource(agent)} disabled={mutation.isPending} />)}
          </>
        )}
        {mutation.isPending && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }} accessibilityLiveRegion="polite">
            <ActivityIndicator size="small" color={colors.accent} />
            <Text style={{ fontSize: fontSize(theme, "sm", 13), color: colors.foreground }}>
              {t(mutation.variables?.kind === "archive" ? "archiving" : "saving")}
            </Text>
          </View>
        )}
        {error && <Text accessibilityRole="alert" style={{ fontSize: fontSize(theme, "sm", 13), color: colors.statusDanger }}>{t(`errors.${error}`)}</Text>}
        <View style={actions}>
          <Action theme={theme} name={t("cancel")} disabled={mutation.isPending} onPress={close} />
          {stage === "archive" && <Action theme={theme} name={t("archive")} primary disabled={mutation.isPending || !canArchive}
            onPress={() => submit({ kind: "archive" })} testID="workspace-tree-archive-confirm" />}
          {stage === "manual" && <Action theme={theme} name={t("save")} primary disabled={renaming || mutation.isPending || (reference.kind === "agent" && !draft.trim())}
            onPress={saveManual} testID="workspace-tree-save-title" />}
          {stage === "choose" && <Action theme={theme} name={t("generate")} primary
            disabled={renaming || !workspaceAgents.some((agent) => agent.key === source?.key)}
            onPress={() => { if (source) startAutomatic(target, source.id); }} testID="workspace-tree-generate-title" />}
        </View>
    </Popover>
  );
}

function RemoveProject({ reference, target, theme, anchor, onClose }: {
  reference: ProjectRef;
  target: MenuTarget;
  theme: Theme;
  anchor: View | null;
  onClose(): void;
}) {
  const { t } = useTranslation(messages);
  const toast = useToast();
  const remove = useRpc(removeProject);
  const host = useHosts().find((item) => item.serverId === reference.hostId);
  const project = useProject(reference);
  const workspaces = useWorkspaces({ hosts: [reference.hostId], where: (item) => item.project.key === reference.key });
  const keys = new Set(workspaces.map((item) => item.key));
  const agents = useAgents({ hosts: [reference.hostId], where: (agent) => keys.has(agent.workspace.key) });
  const workspaceIds = workspaces.map((workspace) => workspace.id);
  const agentIds = agents.map((agent) => agent.id);
  const [expected] = useState({ workspaceIds, agentIds });
  const locked = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const valid = host?.status === "online" && project?.rootPath === target.path
    && sameMembers(expected.workspaceIds, workspaceIds) && sameMembers(expected.agentIds, agentIds);
  function close() { if (!locked.current) onClose(); }
  async function confirm() {
    if (locked.current || !valid || !target.path) return;
    locked.current = true;
    setPending(true);
    setError(undefined);
    try {
      const result = await remove({ hostId: reference.hostId, projectId: reference.id, rootPath: target.path, ...expected });
      if (!result.ok) {
        setError(t(`errors.${result.error}`));
        return;
      }
      toast.show(t("projectRemoved"), { variant: "success" });
      onClose();
    } catch {
      setError(t("errors.removeFailed"));
    } finally {
      locked.current = false;
      setPending(false);
    }
  }
  return <Popover anchor={anchor} theme={theme} title={t("removeProject")} onClose={close} preferredHeight={340}>
    <Text style={{ fontSize: fontSize(theme, "sm", 13), color: theme.colors.foreground, fontWeight: "600" }}>{host?.label || reference.hostId} · {target.label}</Text>
    <Text style={{ fontSize: fontSize(theme, "sm", 13), color: theme.colors.foregroundMuted }}>{target.path}</Text>
    <Text style={{ fontSize: fontSize(theme, "sm", 13), color: theme.colors.foreground }}>{t("removeImpact", { workspaces: workspaces.length, agents: agents.length })}</Text>
    {(error || !valid) && !pending && <Text accessibilityRole="alert" style={{ fontSize: fontSize(theme, "sm", 13), color: theme.colors.statusDanger }}>
      {error || t(host?.status === "online" ? "errors.projectChanged" : "offline")}
    </Text>}
    <View style={actions}>
      <Action theme={theme} name={t("cancel")} disabled={pending} onPress={close} testID="workspace-remove-cancel" />
      <Action theme={theme} name={t(pending ? "removing" : "removeProject")} disabled={!valid || pending}
        destructive onPress={confirm} testID="workspace-remove-confirm" />
    </View>
  </Popover>;
}

export function RenameFailureDialog({ anchor, failure, theme, dismiss, retry, renaming }: {
  anchor: View | null;
  failure: FailedRename;
  theme: Theme;
  dismiss(): void;
  retry(target: MenuTarget, sourceId?: string): void;
  renaming: boolean;
}) {
  const { t } = useTranslation(messages);
  const { target, error, sourceId } = failure;
  const ref = target.reference;
  const workspace = useWorkspace(ref.kind === "workspace" ? ref : "");
  const agent = useAgent(ref.kind === "agent" ? ref : "");
  const current = workspace ? { ...target, title: workspace.title, label: workspaceLabel(workspace).label }
    : agent ? { ...target, title: agent.title, label: agent.title?.trim() || t("untitledAgent") } : target;
  return <Popover title={t("renameFailed")} anchor={anchor} theme={theme} onClose={dismiss}>
      <Text style={{ fontSize: fontSize(theme, "sm", 13), color: theme.colors.foreground, fontWeight: "600" }}>{current.label}</Text>
      <Text accessibilityRole="alert" style={{ fontSize: fontSize(theme, "sm", 13), color: theme.colors.statusDanger }}>{t(`errors.${error}`)}</Text>
      <View style={actions}>
        <Action theme={theme} name={t("close")} onPress={dismiss} testID="workspace-rename-close" />
        <Action theme={theme} name={t("retry")} primary disabled={renaming} testID="workspace-rename-retry"
          onPress={() => { dismiss(); retry(current, sourceId); }} />
      </View>
  </Popover>;
}

export const actions = { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 6 } as const;

function SourceRow({ agent, theme, selected, onSelect, disabled }: {
  agent: AgentRef;
  theme: Theme;
  selected: boolean;
  onSelect(): void;
  disabled: boolean;
}) {
  const { t } = useTranslation(messages);
  const name = useAgent(agent, ({ title }) => title?.trim() ?? "");
  if (name === null) return null;
  return <Action theme={theme} name={name || t("untitledAgent")}
    icon={selected ? "CircleCheck" : "Circle"} selected={selected} disabled={disabled}
    onPress={onSelect} testID={"workspace-tree-source-" + agent.id} />;
}

export function Action({ theme, name, onPress, icon, selected, primary, disabled, testID, destructive }: {
  theme: Theme;
  name: string;
  onPress(): void;
  icon?: string;
  selected?: boolean;
  primary?: boolean;
  destructive?: boolean;
  disabled?: boolean;
  testID?: string;
}) {
  const { colors } = theme;
  const foreground = destructive ? colors.statusDanger : primary ? colors.accentForeground : colors.foreground;
  const compact = useCompact();
  const [hover, setHover] = useState(false);
  return (
    <Pressable
      accessibilityRole={selected === undefined ? "button" : "radio"}
      aria-checked={selected}
      aria-disabled={disabled}
      disabled={disabled}
      onPress={onPress}
      onHoverIn={() => setHover(true)} onHoverOut={() => setHover(false)}
      testID={testID}
      style={({ pressed }) => ({
        flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10,
        minHeight: compact ? 42 : 30, borderRadius: 5, opacity: disabled ? 0.5 : pressed ? 0.8 : 1,
        backgroundColor: primary ? colors.accent : pressed || hover || selected ? colors.surface2 : colors.surface1,
      })}
    >
      {icon && <Icon name={icon} size={16} color={foreground} />}
      <Text style={{ flexShrink: 1, color: foreground, fontSize: fontSize(theme, "sm", 13) }}>{name}</Text>
    </Pressable>
  );
}
