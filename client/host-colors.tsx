import { defineSettings } from "@getpaseo/plugin";
import { useTranslation, type PluginSidebarViewProps, type SettingsState } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Popover, useCompact } from "./popover";
import { Pressable, Text, View } from "react-native";
import { z } from "zod";
import { messages } from "./messages";
import { fontSize, isDarkSurface } from "./theme";
import type { HostHeader } from "./tree";

const colors = ["blue", "teal", "mint", "indigo", "violet", "slate"] as const;
type HostColor = (typeof colors)[number];
type Theme = PluginSidebarViewProps["theme"];
const hues = { blue: 210, teal: 178, mint: 145, indigo: 235, violet: 269, slate: 210 };

export const hostColors = defineSettings({
  id: "host-colors",
  scope: "device",
  version: 1,
  schema: z.object({ overrides: z.record(z.string(), z.enum(colors)).default({}) }),
});

type ColorSettings = SettingsState<typeof hostColors.schema>;

export function selectedColor(settings: ColorSettings, hostId: string): HostColor {
  return settings.status === "ready" ? settings.values.overrides[hostId] ?? "blue" : "blue";
}

export function hostBackground(theme: Theme, color: HostColor) {
  const dark = isDarkSurface(theme.colors.surface0);
  if (color === "slate") return dark ? "hsl(210, 9%, 24%)" : "hsl(210, 14%, 91%)";
  return dark ? `hsl(${hues[color]}, 31%, 22%)` : `hsl(${hues[color]}, 64%, 92%)`;
}

export function HostColorPicker({ host, settings, theme, close, anchor }: {
  anchor: View;
  host: HostHeader;
  settings: ColorSettings;
  theme: Theme;
  close(): void;
}) {
  const { t } = useTranslation(messages);
  const compact = useCompact();
  const current = selectedColor(settings, host.hostId);
  async function choose(color: HostColor) {
    if (settings.status !== "ready" || settings.saving) return;
    if (color === current) return close();
    const overrides = { ...settings.values.overrides };
    if (color === "blue") delete overrides[host.hostId];
    else overrides[host.hostId] = color;
    if (await settings.save({ overrides }, settings.revision)) close();
  }

  return (
    <Popover title={t("hostColor", { name: host.label })} anchor={anchor} theme={theme} width={245}
      preferredHeight={370} onClose={() => { if (!settings.saving) close(); }}>
        {colors.map((color) => (
          <Pressable key={color} testID={"workspace-host-color-" + color}
            accessibilityRole="radio" aria-checked={current === color}
            disabled={settings.status !== "ready" || settings.saving} onPress={() => void choose(color)}
            style={({ pressed }) => ({
              flexDirection: "row", alignItems: "center", minHeight: compact ? 42 : 30, borderRadius: 5,
              paddingHorizontal: 9, backgroundColor: hostBackground(theme, color), opacity: pressed ? 0.75 : 1,
            })}>
            <Text style={{ flex: 1, color: theme.colors.foreground, fontSize: fontSize(theme, "sm", 13) }}>
              {t(`hostColors.${color}`)}
            </Text>
            {current === color && <Icon name="Check" size={16} color={theme.colors.foreground} />}
          </Pressable>
        ))}
        {(settings.saveError || settings.status === "error" || settings.status === "invalid") && (
          <View accessibilityRole="alert">
            <Text style={{ fontSize: fontSize(theme, "sm", 13), color: theme.colors.statusDanger }}>
              {t(settings.saveError ? "hostColorFailed" : "hostColorUnavailable")}
            </Text>
          </View>
        )}
    </Popover>
  );
}
