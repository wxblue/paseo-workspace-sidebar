import { useTranslation, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Icon, ProviderIcon, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation } from "@tanstack/react-query";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { Image, Pressable, Text, View } from "react-native";
import logo from "./icon.json";
import { messages } from "./messages";
import { SESSION_STATUSES, type SessionStatus } from "./status";
import { StatusMark } from "./status-mark";
import { fontSize } from "./theme";

export const SIDEBAR_ID = "workspace-tree";
export interface SidebarController {
  isActive(id: string): boolean;
  select(id: string): Promise<void>;
  selectDefault(): Promise<void>;
  subscribe(listener: () => void): () => void;
}

type Theme = PluginSurfaceProps["theme"];

type DisplayProps = Pick<PluginSurfaceProps, "theme" | "layout">;

function ViewSelector({ controller, theme, layout }: DisplayProps & { controller: SidebarController }) {
  const { t } = useTranslation(messages);
  const toast = useToast();
  const active = useSyncExternalStore(controller.subscribe, () => controller.isActive(SIDEBAR_ID));
  const change = useMutation({
    mutationFn: () => active ? controller.selectDefault() : controller.select(SIDEBAR_ID),
    onError: () => toast.error(t("switchFailed")),
    retry: false,
  });
  const { colors } = theme;
  return (
    <View style={{ flex: 1, flexDirection: layout.compact ? "column" : "row",
      alignItems: layout.compact ? "flex-start" : "center", gap: 12 }}>
      <View style={{ flexShrink: 1, flexGrow: 1, gap: 4 }}>
        <Text style={{ color: colors.foreground, fontWeight: "600", fontSize: fontSize(theme, "base", 14) + 2 }}>
          {t("sidebar")}
        </Text>
        <Text style={{ color: colors.foregroundMuted, fontSize: fontSize(theme, "base", 14) }}>
          {t(active ? "activeView" : "inactiveView")}
        </Text>
      </View>
      <Pressable accessibilityRole="button" testID="workspace-sidebar-select"
        disabled={change.isPending} onPress={() => change.mutate()}
        style={({ pressed }) => ({
          paddingHorizontal: 14, minHeight: 40, borderRadius: 8, justifyContent: "center",
          backgroundColor: active ? colors.surface2 : colors.accent, opacity: pressed || change.isPending ? 0.65 : 1,
        })}>
        <Text style={{ color: active ? colors.foreground : colors.accentForeground, fontWeight: "600" }}>
          {t(active ? "useDefault" : "useView")}
        </Text>
      </Pressable>
    </View>
  );
}

function Preview({ theme, layout }: DisplayProps) {
  const { t } = useTranslation(messages);
  const [projectOpen, setProjectOpen] = useState(true);
  const [workspaceOpen, setWorkspaceOpen] = useState(true);
  const { colors } = theme;
  const text = { color: colors.foreground, fontSize: fontSize(theme, "base", 14) };
  const muted = { color: colors.foregroundMuted, fontSize: fontSize(theme, "sm", 12) };

  function row(level: number, title: string, icon: ReactNode, status?: SessionStatus, toggle?: () => void) {
    const expanded = level === 0 ? projectOpen : workspaceOpen;
    const content = (
      <View style={{
        flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: [0, 14, 46][level],
        minHeight: layout.compact ? 44 : 34,
      }}>
        {toggle && <Icon name={expanded ? "ChevronDown" : "ChevronRight"} size={14} color={colors.foregroundMuted} />}
        <View style={{ width: 16, height: 16 }}>
          {icon}
          {status && status !== "done" && <StatusMark theme={theme} status={status} backgroundColor={colors.surface0} />}
        </View>
        <Text numberOfLines={1} style={{ ...text, flex: 1, fontWeight: level === 0 ? "600" : "400" }}>{title}</Text>
      </View>
    );
    return toggle ? (
      <Pressable accessibilityRole="button" accessibilityLabel={title} aria-expanded={expanded}
        onPress={toggle} style={({ pressed }) => ({ opacity: pressed ? 0.65 : 1 })}>
        {content}
      </Pressable>
    ) : content;
  }

  return (
    <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 300, minWidth: 0, gap: 10 }} testID="workspace-sidebar-preview">
      <Text style={{ ...text, fontWeight: "600" }}>{t("preview")}</Text>
      <View style={{ backgroundColor: colors.surface0, borderWidth: 1, borderColor: colors.border, borderRadius: 10, padding: 12 }}>
        {row(0, "storefront", <Icon name="FolderGit2" size={16} color={colors.foregroundMuted} />,
          projectOpen ? undefined : "needs_input", () => setProjectOpen(!projectOpen))}
        {projectOpen && row(1, `feature/payment (${t("previewTitle")})`,
          <Icon name="GitBranch" size={16} color={colors.foregroundMuted} />,
          workspaceOpen ? undefined : "needs_input", () => setWorkspaceOpen(!workspaceOpen))}
        {projectOpen && workspaceOpen && <>
          {row(2, t("previewSession"), <ProviderIcon provider="codex" size={16} color={colors.foregroundMuted} />, "needs_input")}
          {row(2, t("previewOther"), <ProviderIcon provider="claude" size={16} color={colors.foregroundMuted} />, "attention")}
        </>}
      </View>
      <Text style={muted}>{t("previewHint")}</Text>
      <Text style={{ ...text, fontWeight: "600", marginTop: 8 }}>{t("guideStatus")}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: layout.compact ? 8 : 16, rowGap: 10 }}>
        {SESSION_STATUSES.map((status) => status !== "done" && (
          <View key={status} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <StatusMark inline theme={theme} status={status} backgroundColor={colors.surface0} />
            <Text style={muted}>{t(`statuses.${status}`)}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

export function SidebarDetails({ controller, ...props }: DisplayProps & { controller?: SidebarController }) {
  const { theme, layout } = props;
  const { t } = useTranslation(messages);
  const { colors } = theme;
  const bodySize = fontSize(theme, "base", 14);
  const body = { color: colors.foregroundMuted, fontSize: bodySize, lineHeight: Math.round(bodySize * 1.55) };
  const actions = [
    ["ListFilter", "guideSearch", "guideSearchBody"],
    ["ArrowDownAZ", "sortProjects", "guideSortBody"],
    ["LocateFixed", "locate", "guideLocateBody"],
    ["Inbox", "tasks", "guideTasksBody"],
    ["Tag", "manageLabels", "guideLabelsBody"],
    ["GitBranch", "guideTitle", "guideTitleBody"],
    ["Sparkles", "guideAI", "guideAIBody"],
  ] as const;
  return (
    <View testID="workspace-sidebar-guide" style={{ gap: 22, paddingBottom: 22 }}>
      <View style={{
        flexDirection: "row", alignItems: layout.compact ? "flex-start" : "center", gap: 14, padding: 16,
        borderRadius: 12, backgroundColor: colors.surface1, borderWidth: 1, borderColor: colors.border,
      }}>
        <Image source={logo} style={{ width: 48, height: 48 }} />
        {controller ? <ViewSelector {...props} controller={controller} /> : <Text style={[body, { flex: 1 }]}>{t("selectView")}</Text>}
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 26 }}>
        <Preview theme={theme} layout={layout} />
        <View style={{ flexBasis: 342, flexGrow: 1, flexShrink: 1, minWidth: 0, gap: 16 }}>
          <Text style={{ color: colors.foreground, fontSize: bodySize, fontWeight: "600" }}>{t("guideActions")}</Text>
          {actions.map(([icon, title, description]) => (
            <View key={title} style={{ flexDirection: "row", gap: 10, alignItems: "flex-start" }}>
              <Icon name={icon} size={17} color={colors.foregroundMuted} />
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={{ color: colors.foreground, fontSize: bodySize, fontWeight: "600" }}>{t(title)}</Text>
                <Text style={body}>{t(description)}</Text>
              </View>
            </View>
          ))}
        </View>
      </View>
      <View style={{ flexDirection: "row", gap: 8, paddingTop: 14, borderTopWidth: 1, borderTopColor: colors.border }}>
        <Icon name="Info" size={15} color={colors.foregroundMuted} />
        <View style={{ flex: 1, gap: 6 }}>
          {(["guideConnection", "guideData"] as const).map((key) => (
            <Text key={key} style={{ fontSize: fontSize(theme, "sm", 12), color: colors.foregroundMuted }}>{t(key)}</Text>
          ))}
        </View>
      </View>
    </View>
  );
}
