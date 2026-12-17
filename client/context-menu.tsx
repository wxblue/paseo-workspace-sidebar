import type { PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { BackHandler, Platform, Pressable, Text, View } from "react-native";
import { fontSize } from "./theme";
import { watchMenu } from "./web";
import { fill, gap, inset, panelPosition, popoverSurface, useAnchor } from "./popover";

export type MenuItem = {
  name: string;
  icon: string;
  testID?: string;
  divider?: boolean;
  disabled?: boolean;
  destructive?: boolean;
} & ({ onPress(): void; submenu?: never } | { onPress?: never; submenu(back: () => void): ReactNode });

type Props = Pick<PluginSidebarViewProps, "theme"> & {
  anchor: View;
  label: string;
  compact: boolean;
  items: MenuItem[];
  onClose(): void;
};

export function ContextMenu({ anchor, label, compact, items, theme, onClose }: Props) {
  const { layer, bounds, measure } = useAnchor(anchor, compact ? 208 : 184);
  const [subIndex, setSubIndex] = useState<number | null>(null);
  const submenu = subIndex === null ? undefined : items[subIndex]?.submenu;
  const trigger = useRef<View>(null);
  const child = useRef<View>(null);
  function back() {
    setSubIndex(null);
    trigger.current?.focus();
  }
  const [hover, setHover] = useState<string>();
  const [focus, setFocus] = useState<string>();
  const { colors } = theme;
  const rowHeight = compact ? 44 : 32;
  const menuHeight = 10 + items.reduce((sum, item) => sum + rowHeight + (item.divider ? 9 : 0), 0);
  const close = useRef(onClose);
  close.current = submenu ? back : onClose;

  useEffect(() => {
    if (!bounds || !layer.current) return;
    if (Platform.OS === "android") {
      const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
        close.current();
        return true;
      });
      return () => subscription.remove();
    }
    return watchMenu(layer.current, anchor, onClose, child.current, back, trigger.current);
  }, [anchor, bounds, subIndex]);

  const surface = popoverSurface(theme);
  const flyoutWidth = bounds ? Math.min(212, bounds.available - 2 * inset) : 0;
  const right = bounds ? bounds.left + bounds.width + gap : 0;
  const toRight = bounds && right + flyoutWidth + inset <= bounds.available;
  const sideBySide = bounds && !compact && (toRight || bounds.left >= flyoutWidth + gap + inset);
  const position = bounds && panelPosition(bounds, menuHeight);
  return <View ref={layer} collapsable={false} style={{ ...fill, zIndex: 10 }} onLayout={measure}>
    <Pressable accessible={false} style={fill} onPress={onClose} />
    {bounds && (!submenu || sideBySide) && <View accessibilityRole="menu" accessibilityLabel={label}
      testID="workspace-tree-context-menu"
      style={{
        position: "absolute", left: bounds.left, width: bounds.width,
        ...position, ...surface,
      }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 4 }}>
        {items.map((item, index) => <View key={item.testID ?? item.icon}>
          {item.divider && <View style={{ height: 1, margin: 4, backgroundColor: colors.border }} />}
          <Pressable accessibilityRole="menuitem" accessibilityLabel={item.name} testID={item.testID}
            disabled={item.disabled} aria-disabled={item.disabled}
            ref={item.submenu ? trigger : undefined}
            aria-expanded={item.submenu ? !!submenu : undefined}
            onPress={item.submenu ? () => setSubIndex(subIndex === index ? null : index) : item.onPress}
            onHoverIn={() => setHover(item.name)} onHoverOut={() => setHover(undefined)}
            onFocus={() => { setHover(undefined); setFocus(item.name); }} onBlur={() => setFocus(undefined)}
            style={({ pressed }) => ({
              flexDirection: "row", alignItems: "center", paddingHorizontal: 10, gap: 9,
              minHeight: rowHeight, borderRadius: 5,
              opacity: item.disabled ? 0.4 : 1,
              backgroundColor: pressed || subIndex === index || (hover ?? focus) === item.name ? colors.surface2 : undefined,
            })}>
            <Icon name={item.icon} size={14} color={item.destructive ? colors.statusDanger : colors.foregroundMuted} />
            <Text style={{ flex: 1, color: item.destructive ? colors.statusDanger : colors.foreground, fontSize: fontSize(theme, "sm", 13) }}>
              {item.name}
            </Text>
            {item.submenu && <Icon name="ChevronRight" size={14} color={colors.foregroundMuted} />}
          </Pressable>
        </View>)}
      </ScrollView>
    </View>}
    {bounds && submenu && <View ref={child} testID="workspace-tree-submenu" style={{
      ...surface, ...position, position: "absolute", width: flyoutWidth,
      left: sideBySide ? (toRight ? right : bounds.left - flyoutWidth - gap) : Math.min(bounds.left, bounds.available - flyoutWidth - inset),
    }}>
      {submenu(back)}
    </View>}
  </View>;
}
