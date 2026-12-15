import { useAgent, useAgents, usePaseo, useRpc, useTranslation, useWorkspace, type AgentRef, type PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { Icon, Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { MAX_TITLE_LENGTH, renameTitle, suggestTitle, type TitleFailure } from "../shared/titles";
import { messages } from "./messages";
import { isAgentActive, isWorking } from "./status";
import { fontSize } from "./theme";
import { groupRefs, type RowRef } from "./tree";
import { ContextMenu } from "./context-menu";

type Theme = PluginSidebarViewProps["theme"];
export type MenuStage = { anchor: View } | "manual" | "archive" | "ai";
type Stage = MenuStage | "choose";
type Request = { kind: "manual"; title: string | null } | { kind: "ai"; source: AgentRef["id"] } | { kind: "archive" };

export interface MenuTarget {
  reference: RowRef;
  label: string;
  title: string | null;
  placeholder?: string;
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
  target, initialStage, compact, theme, workspaceAgents, onClose, togglePin, openProject,
}: {
  target: MenuTarget;
  initialStage: MenuStage;
  compact: boolean;
  theme: Theme;
  workspaceAgents: readonly AgentRef[];
  onClose(): void;
  togglePin(target: MenuTarget): Promise<void>;
  openProject: PluginSidebarViewProps["navigation"]["openProject"];
}) {
  const { t } = useTranslation(messages);
  const toast = useToast();
  const paseo = usePaseo();
  const suggest = useRpc(suggestTitle);
  const rename = useRpc(renameTitle);
  const [stage, setStage] = useState<Stage>(initialStage);
  const [draft, setDraft] = useState(target.title ?? "");
  const [source, setSource] = useState<AgentRef | null>(null);
  const [error, setError] = useState<TitleFailure["error"] | "archiveFailed" | null>(null);
  const locked = useRef(false);
  const autoRenamePending = useRef(initialStage === "ai");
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
      if (action.kind === "manual") return rename({ ...input, title: action.title });

      let result;
      try {
        result = await suggest({ ...input, sourceAgentId: action.source });
      } catch {
        return { ok: false as const, error: "generationFailed" as const };
      }
      return result.ok ? rename({ ...input, title: result.title }) : result;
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
  const submit = useCallback((action: Request) => {
    if (locked.current) return;
    locked.current = true;
    setError(null);
    mutate(action);
  }, [mutate]);

  const startAutomatic = useCallback(() => {
    setStage("ai");
    if (reference.kind === "agent") {
      submit({ kind: "ai", source: reference.id });
    } else if (workspaceAgents.length === 1) {
      submit({ kind: "ai", source: workspaceAgents[0].id });
    } else if (workspaceAgents.length > 1) {
      setError(null);
      setStage("choose");
    } else {
      setError("empty");
    }
  }, [reference, submit, workspaceAgents]);

  useEffect(() => {
    if (!autoRenamePending.current) return;
    autoRenamePending.current = false;
    startAutomatic();
  }, [startAutomatic]);

  const close = () => { if (!locked.current) onClose(); };
  const saveManual = () => {
    if (reference.kind === "workspace" || draft.trim()) {
      submit({ kind: "manual", title: draft.trim() || null });
    }
  };
  if (typeof stage === "object") {
    return <ContextMenu anchor={stage.anchor} label={t("menu", { name: target.label })}
      theme={theme} compact={compact} onClose={onClose}
      items={reference.kind === "project" ? [
        { name: t("newWorkspace"), icon: "FolderPlus", onPress: () => { onClose(); openProject(reference); } },
      ] : [
        { name: t(target.pinned ? "unpin" : "pin"), icon: target.pinned ? "PinOff" : "Pin",
          onPress: () => { onClose(); void togglePin(target); } },
        { name: t("rename"), icon: "Pencil", testID: "workspace-tree-rename", onPress: () => setStage("manual") },
        { name: t("aiRename"), icon: "Sparkles", testID: "workspace-tree-ai-rename", onPress: startAutomatic },
        ...(canArchive ? [{ name: t("archive"), icon: "Archive", divider: true, onPress: () => setStage("archive") }] : []),
      ]} />;
  }
  const title = stage === "archive" ? t(reference.kind === "workspace" ? "archiveWorkspace" : "archiveAgent")
    : t(reference.kind === "workspace" ? "renameWorkspace" : "renameAgent");

  return (
    <Modal title={title} open onOpenChange={(open) => { if (!open) close(); }}>
      <Modal.Content>
        {stage === "archive" && (
          <>
            <Text style={{ color: colors.foreground }}>
              {t(reference.kind === "workspace" ? "archiveWorkspacePrompt" : "archiveAgentPrompt", { name: target.label })}
            </Text>
            {!canArchive && <Text accessibilityRole="alert" style={{ color: colors.statusWarning }}>{t("archiveUnavailable")}</Text>}
            <Action theme={theme} name={t("archive")} primary disabled={mutation.isPending || !canArchive}
              onPress={() => submit({ kind: "archive" })} testID="workspace-tree-archive-confirm" />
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
              editable={!mutation.isPending}
              placeholder={target.placeholder}
              placeholderTextColor={colors.foregroundMuted}
              maxLength={MAX_TITLE_LENGTH}
              returnKeyType="done"
              style={{
                padding: 10, color: colors.foreground, borderRadius: 6, borderWidth: 1,
                borderColor: colors.border, backgroundColor: colors.surface1, fontSize: fontSize(theme, "base", 14),
              }}
            />
            {reference.kind === "workspace" && <Text style={{ color: colors.foregroundMuted }}>{t("clearHint")}</Text>}
            <Action theme={theme} name={t("save")} primary disabled={mutation.isPending || (reference.kind === "agent" && !draft.trim())}
              onPress={saveManual} testID="workspace-tree-save-title" />
          </>
        )}
        {stage === "choose" && (
          <>
            <Text style={{ color: colors.foreground }}>{t("source")}</Text>
            {workspaceAgents.map((agent) => <SourceRow key={agent.key} agent={agent} theme={theme}
              selected={source?.key === agent.key} onSelect={() => setSource(agent)} disabled={mutation.isPending} />)}
            <Action theme={theme} name={t("generate")} primary
              disabled={mutation.isPending || !workspaceAgents.some((agent) => agent.key === source?.key)}
              onPress={() => { if (source) submit({ kind: "ai", source: source.id }); }} testID="workspace-tree-generate-title" />
          </>
        )}
        {mutation.isPending && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }} accessibilityLiveRegion="polite">
            <ActivityIndicator size="small" color={colors.accent} />
            <Text style={{ color: colors.foreground }}>
              {t(mutation.variables?.kind === "ai" ? "generating"
                : mutation.variables?.kind === "archive" ? "archiving" : "saving")}
            </Text>
          </View>
        )}
        {error && <Text accessibilityRole="alert" style={{ color: colors.statusDanger }}>{t(`errors.${error}`)}</Text>}
        <Action theme={theme} name={t("cancel")} disabled={mutation.isPending} onPress={close} />
      </Modal.Content>
    </Modal>
  );
}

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

function Action({ theme, name, onPress, icon, selected, primary, disabled, testID }: {
  theme: Theme;
  name: string;
  onPress(): void;
  icon?: string;
  selected?: boolean;
  primary?: boolean;
  disabled?: boolean;
  testID?: string;
}) {
  const { colors } = theme;
  const foreground = primary ? colors.accentForeground : colors.foreground;
  return (
    <Pressable
      accessibilityRole={selected === undefined ? "button" : "radio"}
      aria-checked={selected}
      aria-disabled={disabled}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => ({
        flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12,
        minHeight: 44, borderRadius: 6, opacity: disabled ? 0.5 : 1,
        backgroundColor: primary ? colors.accent : pressed || selected ? colors.surface2 : colors.surface1,
      })}
    >
      {icon && <Icon name={icon} size={16} color={foreground} />}
      <Text style={{ flex: 1, color: foreground, fontSize: fontSize(theme, "base", 14) }}>{name}</Text>
    </Pressable>
  );
}
