import { useTranslation, type PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { ReactNode } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { messages } from "./messages";
import type { SessionStatus } from "./status";
import { isDarkSurface } from "./theme";

// Paseo's sidebar dot colors are distinct from its larger status text and badge colors.
const lightDots = { running: "#268ae0", alert: "#b37824", failed: "#f12e2f", attention: "#299f51" };
const darkDots = { running: "#5caaf6", alert: "#db932e", failed: "#f7796d", attention: "#35c264" };
const dot = { width: 6, height: 6, borderRadius: 3 };

export function StatusMark({ status, theme, backgroundColor, inline = false, count = 1 }: {
  count?: number;
  status: Exclude<SessionStatus, "done">;
  theme: PluginSidebarViewProps["theme"];
  backgroundColor: string;
  inline?: boolean;
}) {
  const { t } = useTranslation(messages);
  const { colors } = theme;
  const palette = isDarkSurface(colors.surface0) ? darkDots : lightDots;
  let mark: ReactNode;
  switch (status) {
    case "running":
      mark = <>
        <ActivityIndicator size="small" color={palette.running}
          style={{ position: "absolute", transform: [{ scale: 0.6 }] }} />
        <View style={{ ...dot, backgroundColor: palette.running }} />
      </>;
      break;
    case "waiting":
      mark = <View style={{ width: 10, height: 10, borderWidth: 1.5, borderStyle: "dashed", borderColor: palette.running, borderRadius: 5 }} />;
      break;
    case "needs_input":
      mark = <View style={{ backgroundColor: palette.alert, width: 12, height: 12, borderRadius: 6 }}>
        <Icon name="CircleAlert" color={backgroundColor} size={12} />
      </View>;
      break;
    case "failed":
      mark = <View style={{ ...dot, backgroundColor: palette.failed }} />;
      break;
    case "attention":
      mark = <View style={{ ...dot, backgroundColor: palette.attention }} />;
      break;
  }
  const size = count > 1 || status === "running" ? 14 : 12;
  const offset = 2 - size / 2;
  return <View accessible accessibilityLabel={t(`statuses.${status}`) + (count > 1 ? " " + count : "")} pointerEvents="none"
    testID={"workspace-tree-status-" + status} style={[
      { width: size, height: size, borderRadius: size / 2, backgroundColor, alignItems: "center", justifyContent: "center" },
      !inline && { position: "absolute", bottom: offset, right: offset },
    ]}>
    {count > 1 ? <Text style={{ color: palette[status === "needs_input" ? "alert" : status === "waiting" ? "running" : status],
      fontWeight: "700", fontSize: count > 9 ? 9 : 11 }}>{count > 9 ? "9+" : count}</Text> : mark}
  </View>;
}
