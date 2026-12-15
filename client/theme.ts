import type { PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { processColor } from "react-native";

type Theme = PluginSidebarViewProps["theme"];
type FontSize = "sm" | "base";

export function fontSize(theme: Theme, name: FontSize, fallback: number) {
  const scaled = theme as Theme & { fontSize?: Partial<Record<FontSize, number>> };
  return scaled.fontSize?.[name] ?? fallback;
}

export function isDarkSurface(surface: string) {
  const color = processColor(surface);
  if (typeof color !== "number") return false;
  const red = (color >>> 16) & 255;
  const green = (color >>> 8) & 255;
  const blue = color & 255;
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue < 128;
}
