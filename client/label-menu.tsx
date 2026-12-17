import { usePaseo, useTranslation, useWorkspace, useWorkspaces, type PluginSidebarViewProps, type WorkspaceRef } from "@getpaseo/plugin/client";
import { Icon, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useContext, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { messages } from "./messages";
import { Catalog, LabelDot } from "./label-display";
import { labelChoices, labelKey } from "./labels";
import { fontSize } from "./theme";

export function LabelMenu({ reference, compact, theme, back }: {
  reference: WorkspaceRef;
  compact: boolean;
  theme: PluginSidebarViewProps["theme"];
  back(): void;
}) {
  const { t } = useTranslation(messages);
  const paseo = usePaseo();
  const toast = useToast();
  const labels = useWorkspace(reference, (workspace) => workspace.labels);
  const groups = useWorkspaces({ hosts: [reference.hostId], groupBy: (workspace) => workspace.labels });
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState<string>();
  const [pending, setPending] = useState(false);
  const locked = useRef(false);
  const { colors } = theme;
  const height = compact ? 44 : 32;
  const textStyle = { color: colors.foreground, fontSize: fontSize(theme, "sm", 13) };
  const name = query.replace(/\s+/g, " ").trim();
  const needle = name.toLowerCase();
  const catalog = useContext(Catalog);
  const native = catalog?.hostId === reference.hostId ? catalog.labels.map((label) => label.name) : [];
  const choices = labelChoices([...native, ...groups.map((group) => group.key)]).filter(({ key }) => key.includes(needle));
  const create = !!name && !choices.some(({ key }) => key === needle);

  async function update(label: string, assigned: boolean) {
    if (locked.current || !labels) return;
    locked.current = true;
    setPending(true);
    try {
      await paseo.workspaces.ref(reference).setLabel(label, { assigned });
      if (assigned) setQuery("");
    } catch {
      toast.error(t("labelFailed"));
    } finally {
      locked.current = false;
      setPending(false);
    }
  }

  function option(label: string, isNew: boolean) {
    const checked = labels?.some((value) => labelKey(value) === labelKey(label)) ?? false;
    const title = isNew ? t("addLabel", { name: label }) : label;
    return <Pressable key={label} accessibilityRole={isNew ? "button" : "checkbox"}
      accessibilityLabel={title} aria-checked={isNew ? undefined : checked}
      testID={isNew ? "workspace-label-create" : "workspace-label-option"}
      disabled={pending || !labels} onPress={() => void update(label, !checked)}
      onHoverIn={() => setHighlight(label)} onHoverOut={() => setHighlight(undefined)}
      onFocus={() => setHighlight(label)} onBlur={() => setHighlight(undefined)}
      style={({ pressed }) => ({
        minHeight: height, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 8,
        backgroundColor: pressed || highlight === label ? colors.surface2 : undefined, borderRadius: 5,
      })}>
      <Icon name={isNew ? "Plus" : checked ? "SquareCheck" : "Square"} size={15}
        color={checked ? colors.accent : colors.foregroundMuted} />
      <LabelDot name={label} theme={theme} hostId={reference.hostId} />
      <Text style={{ ...textStyle, flex: 1 }}>{title}</Text>
    </Pressable>;
  }

  return <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 4 }}>
    <Pressable accessibilityRole="button" accessibilityLabel={t("back")} onPress={back} testID="workspace-label-back"
      style={{ minHeight: height, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 6 }}>
      <Icon name="ChevronLeft" size={15} color={colors.foregroundMuted} />
      <Text style={{ ...textStyle, fontWeight: "600" }}>{t("labels")}</Text>
    </Pressable>
    <View style={{ padding: 4 }}>
      <TextInput testID="workspace-label-search" accessibilityLabel={t("findLabel")} placeholder={t("findLabel")}
        placeholderTextColor={colors.foregroundMuted} value={query} onChangeText={setQuery}
        autoFocus={!compact} editable={!pending && !!labels} autoCorrect={false} autoCapitalize="none"
        onSubmitEditing={() => { if (create) void update(name, true); }}
        style={{ ...textStyle, minHeight: height, paddingHorizontal: 8, backgroundColor: colors.surface0,
          borderRadius: 5, borderWidth: 1, borderColor: colors.border }} />
    </View>
    {create && option(name, true)}
    {choices.map(({ name }) => option(name, false))}
    {!choices.length && !create && <Text style={{ ...textStyle, color: colors.foregroundMuted, padding: 8 }}>
      {labels ? t("noLabels") : t("errors.unavailable")}
    </Text>}
  </ScrollView>;
}
