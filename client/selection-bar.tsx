import { fontSize } from "./theme";
import { usePaseo, useTranslation, useWorkspace, type PluginHostSummary, type PluginSidebarViewProps, type WorkspaceRef } from "@getpaseo/plugin/client";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { Popover } from "./popover";
import { useEffect, useRef, useState } from "react";
import { BackHandler, Platform, Pressable, Text, View } from "react-native";
import { Action, actions } from "./menu";
import { messages } from "./messages";
import { archiveSelected, type ArchiveFailure, type Selection } from "./selection";
import { workspaceLabel } from "./tree";
import { watchSelection } from "./web";

type Theme = PluginSidebarViewProps["theme"];

export function SelectionBar({ selection, setSelection, hosts, busy, theme, overlay }: {
  selection: Selection;
  setSelection(value: Selection | null): void;
  hosts: readonly PluginHostSummary[];
  busy: ReadonlySet<string>;
  theme: Theme;
  overlay: boolean;
}) {
  const { t } = useTranslation(messages);
  const { colors } = theme;
  const toast = useToast();
  const paseo = usePaseo();
  const [confirm, setConfirm] = useState(false);
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState(new Map<string, ArchiveFailure>());
  const locked = useRef(false);
  const bar = useRef<View>(null);
  const latest = useRef({ hosts, busy });
  latest.current = { hosts, busy };
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (overlay || confirm || !bar.current) return;
    const exit = () => setSelection(null);
    if (Platform.OS === "android") {
      const sub = BackHandler.addEventListener("hardwareBackPress", () => { exit(); return true; });
      return () => sub.remove();
    }
    return watchSelection(bar.current, exit);
  }, [confirm, overlay, setSelection]);

  function close() {
    if (locked.current) return;
    setConfirm(false);
    setErrors(new Map());
  }

  async function archive() {
    if (locked.current) return;
    locked.current = true;
    setPending(true);
    const result = await archiveSelected(selection, paseo.workspaces, (ref) => {
      if (!mounted.current) return "unavailable";
      const host = latest.current.hosts.find((item) => item.serverId === ref.hostId);
      if (host?.status !== "online") return "offline";
      if (latest.current.busy.has(ref.key)) return "busyWorkspace";
    });
    locked.current = false;
    if (!mounted.current) return;
    setPending(false);
    if (!result.remaining.size) {
      setSelection(null);
      toast.show(t("archived"), { variant: "success" });
      return;
    }
    setErrors(result.errors);
    setSelection({ ...selection, refs: result.remaining });
  }

  const count = selection.refs.size;
  return <><View ref={bar} collapsable={false} testID="workspace-selection" style={{
    flexDirection: "row", alignItems: "center", gap: 6, padding: 6, borderTopWidth: 1,
    borderColor: colors.border, backgroundColor: colors.surface1,
  }}>
    <Text style={{ fontSize: fontSize(theme, "sm", 13), color: colors.foreground, flex: 1, paddingLeft: 6 }} accessibilityLiveRegion="polite">
      {t("selectedCount", { count })}
    </Text>
    <Action name={t("archive")} theme={theme} primary disabled={!count || pending} testID="workspace-selection-archive"
      onPress={() => setConfirm(true)} />
    <Pressable accessibilityRole="button" accessibilityLabel={t("exitSelection")} testID="workspace-selection-exit"
      disabled={pending} onPress={() => setSelection(null)} style={{ width: 40, height: 44, alignItems: "center", justifyContent: "center" }}>
      <Icon name="X" size={16} color={colors.foregroundMuted} />
    </Pressable>
  </View>
    {confirm && <Popover title={t("confirmSelection")} anchor={bar.current} theme={theme} onClose={close} width={390}>
        <Text style={{ fontSize: fontSize(theme, "sm", 13), color: colors.foreground }}>{t("archiveSummary")}</Text>
        {Array.from(selection.refs.values(), (ref) => <SelectedWorkspace key={ref.key} reference={ref}
          host={hosts.find((host) => host.serverId === ref.hostId)?.label || ref.hostId}
          error={errors.get(ref.key)} theme={theme} />)}
        <View style={actions}>
          <Action theme={theme} testID="workspace-selection-cancel" name={t("cancel")} onPress={close} disabled={pending} />
          <Action theme={theme} primary testID="workspace-selection-confirm" disabled={pending}
            name={t(pending ? "archiving" : errors.size ? "retryArchive" : "archive")} onPress={archive} />
        </View>
    </Popover>}
  </>;
}

function SelectedWorkspace({ reference, host, error, theme }: {
  reference: WorkspaceRef;
  host: string;
  error?: ArchiveFailure;
  theme: Theme;
}) {
  const { t } = useTranslation(messages);
  const { colors } = theme;
  const workspace = useWorkspace(reference);
  return <View testID="workspace-selection-target" style={{ gap: 3 }}>
    <Text style={{ fontSize: fontSize(theme, "sm", 13), color: colors.foreground }}>
      {host} · {workspace ? (workspace.projectDisplayName || t("ungrouped")) + " / " + workspaceLabel(workspace).label : reference.id}
    </Text>
    {workspace && <Text style={{ fontSize: fontSize(theme, "sm", 13), color: colors.foregroundMuted }}>{workspace.directory}</Text>}
    {error && <Text accessibilityRole="alert" style={{ fontSize: fontSize(theme, "sm", 13), color: colors.statusDanger }}>{t(error)}</Text>}
  </View>;
}
