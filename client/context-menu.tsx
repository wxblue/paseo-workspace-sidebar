import type { PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { BackHandler, Platform, Pressable, Text, View } from "react-native";
import { fontSize } from "./theme";
import { watchMenu } from "./web";

type Item = {
  name: string;
  icon: string;
  testID?: string;
  divider?: boolean;
  onPress(): void;
};

type Props = Pick<PluginSidebarViewProps, "theme"> & {
  anchor: View;
  label: string;
  compact: boolean;
  items: Item[];
  onClose(): void;
};

const fill = { position: "absolute", top: 0, bottom: 0, left: 0, right: 0 } as const;
const gap = 3;
const inset = 5;

export function ContextMenu({ anchor, label, compact, items, theme, onClose }: Props) {
  const layer = useRef<View>(null);
  const [bounds, setBounds] = useState<{ right: number; above: number; below: number; width: number; height: number }>();
  const [hover, setHover] = useState<string>();
  const [focus, setFocus] = useState<string>();
  const { colors } = theme;
  const rowHeight = compact ? 44 : 32;
  const height = 10 + items.reduce((sum, item) => sum + rowHeight + (item.divider ? 9 : 0), 0);
  const upwards = bounds && bounds.below < height && bounds.above > bounds.below;
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (!bounds || !layer.current) return;
    if (Platform.OS === "android") {
      const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
        close.current();
        return true;
      });
      return () => subscription.remove();
    }
    return watchMenu(layer.current, anchor, () => close.current());
  }, [anchor, bounds]);

  function measure() {
    // Measure in the same coordinate space, including any drawer offset.
    layer.current?.measureInWindow((left, top, width, height) => {
      anchor.measureInWindow((x, y, w, h) => {
        if (!layer.current) return;
        if (!w || !h || y + h <= top || y >= top + height) return close.current();
        const menuWidth = Math.min(compact ? 208 : 184, width - 2 * inset);
        setBounds({
          width: menuWidth, height,
          right: Math.max(inset, Math.min(width - menuWidth - inset, left + width - x - w)),
          above: y - top - gap,
          below: top + height - y - h - gap,
        });
      });
    });
  }

  return <View ref={layer} collapsable={false} style={{ ...fill, zIndex: 10 }} onLayout={measure}>
    <Pressable accessible={false} style={fill} onPress={onClose} />
    {bounds && <View accessibilityRole="menu" accessibilityLabel={label}
      testID="workspace-tree-context-menu"
      style={{
        position: "absolute", right: bounds.right, width: bounds.width,
        ...(upwards ? { bottom: bounds.height - bounds.above } : { top: bounds.height - bounds.below }),
        maxHeight: (upwards ? bounds.above : bounds.below) - inset,
        borderRadius: 9, borderColor: colors.border, borderWidth: 1, backgroundColor: colors.surface1,
        shadowColor: "#000", shadowOffset: { width: 0, height: 3 }, shadowRadius: 10, shadowOpacity: 0.2, elevation: 5,
      }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 4 }}>
        {items.map((item) => <View key={item.icon}>
          {item.divider && <View style={{ height: 1, margin: 4, backgroundColor: colors.border }} />}
          <Pressable accessibilityRole="menuitem" accessibilityLabel={item.name} testID={item.testID}
            onPress={item.onPress} onHoverIn={() => setHover(item.icon)} onHoverOut={() => setHover(undefined)}
            onFocus={() => { setHover(undefined); setFocus(item.icon); }} onBlur={() => setFocus(undefined)}
            style={({ pressed }) => ({
              flexDirection: "row", alignItems: "center", paddingHorizontal: 10, gap: 9,
              minHeight: rowHeight, borderRadius: 5,
              backgroundColor: pressed || (hover ?? focus) === item.icon ? colors.surface2 : undefined,
            })}>
            <Icon name={item.icon} size={16} color={colors.foregroundMuted} />
            <Text style={{ flex: 1, color: colors.foreground, fontSize: fontSize(theme, compact ? "base" : "sm", 13) }}>
              {item.name}
            </Text>
          </Pressable>
        </View>)}
      </ScrollView>
    </View>}
  </View>;
}
