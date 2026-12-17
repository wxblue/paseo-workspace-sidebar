import { useTranslation, type PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { BackHandler, Platform, Pressable, Text, View } from "react-native";
import { messages } from "./messages";
import { raiseOverlay, watchPopover } from "./web";
import { fontSize } from "./theme";

export const CompactLayout = createContext(false);
export const useCompact = () => useContext(CompactLayout);
export type Point = { x: number; y: number };
export const ClickPoint = createContext<Point | undefined>(undefined);

type Theme = PluginSidebarViewProps["theme"];
export const fill = { position: "absolute", top: 0, bottom: 0, left: 0, right: 0 } as const;
export const gap = 3;
export const inset = 5;

export function popoverSurface(theme: Theme) {
  return {
    borderRadius: 9, borderColor: theme.colors.border, borderWidth: 1, backgroundColor: theme.colors.surface1,
    shadowColor: "#000", shadowOffset: { width: 0, height: 3 }, shadowRadius: 10, shadowOpacity: 0.2, elevation: 5,
  };
}

export function useAnchor(anchor: View | null, preferredWidth: number) {
  const layer = useRef<View>(null);
  const compact = useCompact();
  const point = useContext(ClickPoint);
  const [bounds, setBounds] = useState<{ left: number; above: number; below: number; width: number; height: number; available: number; sideY?: number }>();
  useLayoutEffect(() => raiseOverlay(layer.current), []);
  function measure() {
    layer.current?.measureInWindow((left, top, width, height) => {
      const panelWidth = Math.min(preferredWidth, width - 2 * inset);
      function place(x: number, y: number, w: number, h: number) {
        if (!layer.current) return;
        // A failed background operation may refer to a row now hidden by a filter.
        const visible = !!(w && h && y + h > top && y < top + height);
        const side = (point?.x ?? (x + w)) - left + gap;
        const fitsRight = visible && !compact && side + panelWidth + inset <= width;
        setBounds({
          width: panelWidth, height, available: width,
          left: fitsRight ? side : Math.max(inset, Math.min(width - panelWidth - inset, x + w - left - panelWidth)),
          sideY: fitsRight ? (point?.y ?? y) - top : undefined,
          above: visible ? y - top - gap : height - inset,
          below: visible ? top + height - y - h - gap : 0,
        });
      }
      if (anchor) anchor.measureInWindow(place);
      else place(0, 0, 0, 0);
    });
  }
  return { layer, bounds, measure };
}

export function panelPosition(bounds: NonNullable<ReturnType<typeof useAnchor>["bounds"]>, desired: number) {
  if (bounds.sideY !== undefined) {
    const top = Math.max(inset, Math.min(bounds.sideY, bounds.height - desired - inset));
    return { top, maxHeight: bounds.height - top - inset };
  }
  return bounds.below < desired && bounds.above > bounds.below
    ? { bottom: bounds.height - bounds.above, maxHeight: bounds.above - inset }
    : { top: bounds.height - bounds.below, maxHeight: bounds.below - inset };
}

export function Popover({ anchor, title, theme, onClose, children, width = 284, preferredHeight = 210 }: {
  anchor: View | null;
  title: string;
  theme: Theme;
  onClose(): void;
  children: ReactNode;
  width?: number;
  preferredHeight?: number;
}) {
  const { t } = useTranslation(messages);
  const { layer, bounds, measure } = useAnchor(anchor, width);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!bounds || !layer.current) return;
    if (Platform.OS === "android") {
      const listener = BackHandler.addEventListener("hardwareBackPress", () => {
        close.current();
        return true;
      });
      return () => listener.remove();
    }
    return watchPopover(layer.current, anchor, () => close.current());
  }, [bounds, anchor]);
  const compact = useCompact();
  const closeSize = compact ? 40 : 30;
  return <View ref={layer} collapsable={false} style={{ ...fill, zIndex: 12 }} onLayout={measure}>
    <Pressable accessible={false} style={fill} onPress={onClose} />
    {bounds && <View role="dialog" accessibilityLabel={title} testID="workspace-sidebar-popover" style={{
      ...popoverSurface(theme), position: "absolute", width: bounds.width, left: bounds.left,
      ...panelPosition(bounds, preferredHeight),
    }}>
      <View style={{ flexDirection: "row", alignItems: "center", paddingLeft: 12 }}>
        <Text accessibilityRole="header" style={{ flex: 1, fontSize: fontSize(theme, "sm", 13), fontWeight: "600", color: theme.colors.foreground }}>{title}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={t("close")} onPress={onClose}
          testID="workspace-popover-close" style={{ width: closeSize, height: closeSize, alignItems: "center", justifyContent: "center" }}>
          <Icon name="X" size={16} color={theme.colors.foregroundMuted} />
        </Pressable>
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 10, paddingTop: 6, gap: 7 }}>
        {children}
      </ScrollView>
    </View>}
  </View>;
}
