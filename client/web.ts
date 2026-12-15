import { Platform, type View } from "react-native";

type KeyEvent = { key: string; preventDefault(): void; stopPropagation(): void };
type PointerEvent = { target: unknown };
type WebMenu = {
  contains(node: unknown): boolean;
  querySelectorAll(selector: string): ArrayLike<View>;
  ownerDocument: {
    activeElement: unknown;
    addEventListener(type: string, handler: (event: KeyEvent & PointerEvent) => void, capture: boolean): void;
    removeEventListener(type: string, handler: (event: KeyEvent & PointerEvent) => void, capture: boolean): void;
  };
};

// The sidebar only covers part of the desktop. Dismiss on clicks elsewhere in Paseo too.
export function watchMenu(view: View, anchor: View, dismiss: () => void) {
  if (Platform.OS !== "web") return;
  const layer = view as unknown as WebMenu;
  const doc = layer.ownerDocument;
  const items = () => Array.from(layer.querySelectorAll('[role="menuitem"]'));
  const outside = (event: PointerEvent) => {
    if (!layer.contains(event.target)) dismiss();
  };
  const keyboard = (event: KeyEvent) => {
    if (event.key === "Tab") {
      anchor.focus();
      dismiss();
      return;
    }
    if (!["Escape", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") {
      dismiss();
      anchor.focus();
      return;
    }
    const rows = items();
    const current = rows.findIndex((row) => row === doc.activeElement);
    const index = event.key === "Home" ? 0 : event.key === "End" ? rows.length - 1
      : (current + (event.key === "ArrowUp" ? -1 : 1) + rows.length) % rows.length;
    rows[index]?.focus();
  };
  items()[0]?.focus();
  doc.addEventListener("pointerdown", outside, true);
  doc.addEventListener("keydown", keyboard, true);
  return () => {
    doc.removeEventListener("pointerdown", outside, true);
    doc.removeEventListener("keydown", keyboard, true);
  };
}
