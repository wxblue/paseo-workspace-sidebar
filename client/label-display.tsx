import { defineSettings } from "@getpaseo/plugin";
import type { PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { Text, View } from "react-native";
import { z } from "zod";
import { labelHue, labelKey, nativeHues } from "./labels";
import { createContext, useContext } from "react";
import type { LabelCatalog } from "../shared/labels";
import { isDarkSurface } from "./theme";

type Theme = PluginSidebarViewProps["theme"];

export const labelPreferences = defineSettings({
  id: "workspace-labels",
  scope: "device",
  version: 1,
  schema: z.object({
    visible: z.boolean().default(true),
    selected: z.array(z.string()).default([]),
  }),
});

export const Catalog = createContext<LabelCatalog | null>(null);

function useHue(name: string, hostId?: string) {
  const catalog = useContext(Catalog);
  const native = catalog && (!hostId || catalog.hostId === hostId)
    ? catalog.labels.find((label) => labelKey(label.name) === labelKey(name)) : undefined;
  return native ? nativeHues[native.color] : labelHue(name);
}

export function LabelDot({ name, theme, hostId }: { name: string; theme: Theme; hostId?: string }) {
  const hue = useHue(name, hostId);
  const lightness = isDarkSurface(theme.colors.surface1) ? 68 : 40;
  return <View style={{ width: 8, height: 8, borderRadius: 4,
    backgroundColor: `hsl(${hue}, 65%, ${lightness}%)` }} />;
}

export function WorkspaceLabels({ labels, theme, minimal, hostId }: {
  hostId: string;
  labels: readonly string[];
  theme: Theme;
  minimal: boolean;
}) {
  const hue = useHue(labels[0] ?? "", hostId);
  if (!labels.length) return null;
  const dark = isDarkSurface(theme.colors.surface0);
  return <View testID="workspace-row-labels" accessibilityLabel={labels.join(", ")}
    style={{ flexDirection: "row", alignItems: "center", maxWidth: "36%", gap: 3 }}>
    {minimal ? <LabelDot name={labels[0]} theme={theme} hostId={hostId} /> :
      <View style={{ flexShrink: 1, borderRadius: 5, paddingHorizontal: 6, paddingVertical: 2,
        backgroundColor: `hsl(${hue}, 48%, ${dark ? 23 : 92}%)` }}>
        <Text numberOfLines={1} style={{ fontSize: 11, fontWeight: "500",
          color: `hsl(${hue}, 75%, ${dark ? 83 : 27}%)` }}>{labels[0]}</Text>
      </View>}
    {labels.length > 1 && !minimal &&
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>+{labels.length - 1}</Text>}
  </View>;
}
