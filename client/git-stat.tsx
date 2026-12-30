import type { PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { Text, View } from "react-native";
import { fontSize } from "./theme";

export type DiffStat = { additions: number; deletions: number };

export function GitStat({ diff, theme }: { diff: DiffStat; theme: PluginSidebarViewProps["theme"] }) {
  if (!diff.additions && !diff.deletions) return null;
  const style = { fontSize: fontSize(theme, "sm", 13) - 1, flexShrink: 1 };
  return <View testID="workspace-git-stat" style={{ flexDirection: "row", gap: 4, maxWidth: "36%" }}>
    {diff.additions > 0 && <Text numberOfLines={1} style={{ ...style, color: theme.colors.statusSuccess }}>+{diff.additions}</Text>}
    {diff.deletions > 0 && <Text numberOfLines={1} style={{ ...style, color: theme.colors.statusDanger }}>−{diff.deletions}</Text>}
  </View>;
}
