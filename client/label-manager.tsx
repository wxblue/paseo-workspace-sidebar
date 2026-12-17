import { useRpc, useTranslation, type PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { Icon, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useRef, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { labelColors, labelKey, manageLabel, type LabelCatalog, type NativeLabel } from "../shared/labels";
import { LabelDot } from "./label-display";
import { nativeHues } from "./labels";
import { Action, actions } from "./menu";
import { messages } from "./messages";
import { useCompact } from "./popover";
import { fontSize } from "./theme";

export function LabelManager({ theme, catalog, host, back }: {
  theme: PluginSidebarViewProps["theme"];
  catalog: LabelCatalog;
  host: string;
  back(): void;
}) {
  const { t } = useTranslation(messages);
  const manage = useRpc(manageLabel);
  const toast = useToast();
  const compact = useCompact();
  const locked = useRef(false);
  const [pending, setPending] = useState(false);
  const [original, setOriginal] = useState<NativeLabel>();
  const [draft, setDraft] = useState<NativeLabel>();
  const [impact, setImpact] = useState<number>();
  const [error, setError] = useState<string>();
  const { colors } = theme;
  const text = { fontSize: fontSize(theme, "sm", 13), color: colors.foreground };
  const name = draft?.name.trim().replace(/\s+/g, " ") ?? "";
  const conflict = catalog.labels.some((item) => item.name !== original?.name && labelKey(item.name) === labelKey(name));
  const canSave = !!name && !conflict && (name !== original?.name || draft?.color !== original?.color);

  function edit(item?: NativeLabel) {
    setOriginal(item);
    setDraft(item);
    setImpact(undefined);
    setError(undefined);
  }
  async function submit(kind: "inspect" | "delete" | "edit") {
    if (!original || !draft || locked.current || (kind === "edit" && !canSave)) return;
    if (kind === "delete" && impact === undefined) return;
    locked.current = true;
    setPending(true);
    setError(undefined);
    try {
      const action = kind === "edit" ? { kind, name, color: draft.color }
        : kind === "delete" ? { kind, count: impact! } : { kind };
      const result = await manage({ hostId: catalog.hostId, expected: original, action });
      if (!result.ok) {
        setImpact(undefined);
        setError(t(result.error));
      } else if (kind === "inspect") {
        setImpact(result.count);
      } else {
        edit();
      }
    } catch {
      setImpact(undefined);
      toast.error(t("labelUnavailable"));
    } finally {
      locked.current = false;
      setPending(false);
    }
  }

  return <>
    <Text style={{ ...text, color: colors.foregroundMuted }}>{t("labelScope", { host })}</Text>
    {original && draft ? <>
      {impact === undefined ? <>
        <TextInput autoFocus={!compact} testID="workspace-label-name" accessibilityLabel={t("labelName")}
          value={draft.name} onChangeText={(value) => setDraft({ ...draft, name: value })} editable={!pending}
          maxLength={256} autoCapitalize="none" onSubmitEditing={() => void submit("edit")}
          style={{ ...text, backgroundColor: colors.surface0, borderColor: colors.border, borderWidth: 1,
            borderRadius: 5, paddingVertical: compact ? 9 : 6, paddingHorizontal: 8 }} />
        <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "center" }}>
          {labelColors.map((color) => <Pressable key={color} accessibilityRole="radio" aria-checked={draft.color === color}
            accessibilityLabel={t(`labelColors.${color}`)} disabled={pending} testID={"workspace-label-color-" + color}
            onPress={() => setDraft({ ...draft, color })}
            style={{ width: compact ? "20%" : "10%", minHeight: compact ? 42 : 32, alignItems: "center", justifyContent: "center" }}>
            <View style={{ width: 21, height: 21, borderRadius: 11, alignItems: "center", justifyContent: "center",
              backgroundColor: `hsl(${nativeHues[color]}, 70%, 46%)` }}>
              {draft.color === color && <Icon name="Check" size={14} color="#fff" />}
            </View>
          </Pressable>)}
        </View>
        {conflict && <Text accessibilityRole="alert" style={{ ...text, color: colors.statusDanger }}>{t("labelConflict")}</Text>}
        <View style={actions}>
          <Action theme={theme} destructive disabled={pending} name={t("deleteLabel")} testID="workspace-label-delete"
            onPress={() => void submit("inspect")} />
          <Action theme={theme} disabled={pending} name={t("cancel")} onPress={() => edit()} />
          <Action theme={theme} primary disabled={pending || !canSave} name={t("save")} testID="workspace-label-save"
            onPress={() => void submit("edit")} />
        </View>
      </> : <>
        <Text testID="workspace-label-impact" style={text}>{t("labelImpact", { name: original.name, count: impact })}</Text>
        <View style={actions}>
          <Action theme={theme} disabled={pending} name={t("cancel")} testID="workspace-label-cancel-delete"
            onPress={() => setImpact(undefined)} />
          <Action theme={theme} destructive disabled={pending} name={t("deleteLabel")} testID="workspace-label-confirm-delete"
            onPress={() => void submit("delete")} />
        </View>
      </>}
      {pending && <ActivityIndicator size="small" color={colors.accent} />}
      {error && <Text accessibilityRole="alert" style={{ ...text, color: colors.statusDanger }}>{error}</Text>}
    </> : <>
      <Action theme={theme} name={t("back")} icon="ChevronLeft" onPress={back} testID="workspace-manage-back" />
      {!catalog.labels.length && <Text style={text}>{t("labelEmpty")}</Text>}
      {[...catalog.labels].sort((a, b) => a.name.localeCompare(b.name)).map((item) =>
        <Pressable key={item.name} accessibilityRole="button" onPress={() => edit(item)} testID={"workspace-edit-label-" + labelKey(item.name)}
          style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 9,
            minHeight: compact ? 42 : 32, borderRadius: 5, backgroundColor: pressed ? colors.surface2 : colors.surface0 })}>
          <LabelDot name={item.name} theme={theme} />
          <Text style={{ ...text, flex: 1 }}>{item.name}</Text>
          <Icon name="Pencil" size={13} color={colors.foregroundMuted} />
        </Pressable>)}
    </>}
  </>;
}
