import { Platform, type View } from "react-native";

// Use the browser's top layer to escape the sidebar's scrolling/clipping parents.
// Older WebViews and native clients keep the in-sidebar overlay.
export function raiseOverlay(view: View | null) {
  if (Platform.OS !== "web" || !view) return;
  const element = view as unknown as {
    showPopover?(): void;
    hidePopover(): void;
    setAttribute(key: string, value: string): void;
    removeAttribute(key: string): void;
    style: { cssText: string };
  };
  if (!element.showPopover) return;
  const original = element.style.cssText;
  function restore() {
    element.removeAttribute("popover");
    element.style.cssText = original;
  }
  try {
    element.setAttribute("popover", "manual");
    Object.assign(element.style, { position: "fixed", margin: "0", padding: "0", border: "0",
      width: "100%", height: "100%", background: "transparent", overflow: "visible" });
    element.showPopover();
    return () => { element.hidePopover(); restore(); };
  } catch {
    restore();
  }
}

type KeyEvent = { key: string; preventDefault(): void; stopPropagation(): void };
type PointerEvent = { target: unknown };
type WebMenu = {
  contains(node: unknown): boolean;
  querySelectorAll(selector: string): ArrayLike<View>;
  ownerDocument: {
    activeElement: unknown;
    querySelector(selector: string): unknown;
    addEventListener(type: string, handler: (event: KeyEvent & PointerEvent) => void, capture: boolean): void;
    removeEventListener(type: string, handler: (event: KeyEvent & PointerEvent) => void, capture: boolean): void;
  };
};

// The sidebar only covers part of the desktop. Dismiss on clicks elsewhere in Paseo too.
export function watchMenu(view: View, anchor: View, dismiss: () => void, child: View | null,
  back: () => void, trigger: View | null) {
  if (Platform.OS !== "web") return;
  const layer = view as unknown as WebMenu;
  const doc = layer.ownerDocument;
  const panel = (child as unknown as WebMenu | null) ?? layer;
  const items = () => Array.from(panel.querySelectorAll(child
    ? '[role="button"],[role="checkbox"],input' : '[role="menuitem"]:not([aria-disabled="true"])'));
  const outside = (event: PointerEvent) => {
    if (!layer.contains(event.target)) dismiss();
  };
  const keyboard = (event: KeyEvent) => {
    if (child && (event.key === "Escape" || (event.key === "ArrowLeft" && !isInput(doc.activeElement)))) {
      event.preventDefault();
      event.stopPropagation();
      back();
      return;
    }
    if (trigger && !child && doc.activeElement === trigger && event.key === "ArrowRight") {
      event.preventDefault();
      event.stopPropagation();
      (trigger as unknown as { click(): void }).click();
      return;
    }
    if (child && isInput(doc.activeElement) && ["Home", "End"].includes(event.key)) return;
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
  if (!child && !layer.contains(doc.activeElement)) items()[0]?.focus();
  doc.addEventListener("pointerdown", outside, true);
  doc.addEventListener("keydown", keyboard, true);
  return () => {
    doc.removeEventListener("pointerdown", outside, true);
    doc.removeEventListener("keydown", keyboard, true);
  };
}

function isInput(node: unknown) {
  return (node as { tagName?: string } | null)?.tagName === "INPUT";
}

export function watchPopover(view: View, anchor: View | null, dismiss: () => void) {
  if (Platform.OS !== "web") return;
  const layer = view as unknown as WebMenu;
  const doc = layer.ownerDocument;
  const outside = (event: PointerEvent) => {
    if (!layer.contains(event.target)) dismiss();
  };
  const keyboard = (event: KeyEvent & { shiftKey?: boolean }) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      dismiss();
      anchor?.focus();
    }
    if (event.key === "Tab") {
      const items = Array.from(layer.querySelectorAll('[role="dialog"] [tabindex="0"],[role="dialog"] input'));
      const current = items.findIndex((item) => item === doc.activeElement);
      if (items.length) {
        event.preventDefault();
        items[(current + (event.shiftKey ? -1 : 1) + items.length) % items.length].focus();
      }
    }
  };
  if (!layer.contains(doc.activeElement)) layer.querySelectorAll('[role="dialog"] [role="button"]')[0]?.focus();
  doc.addEventListener("pointerdown", outside, true);
  doc.addEventListener("keydown", keyboard, true);
  return () => {
    doc.removeEventListener("pointerdown", outside, true);
    doc.removeEventListener("keydown", keyboard, true);
  };
}

export function watchSelection(view: View, exit: () => void) {
  if (Platform.OS !== "web") return;
  const doc = (view as unknown as WebMenu).ownerDocument;
  const keyboard = (event: KeyEvent) => {
    if (event.key !== "Escape" || doc.querySelector('[role="dialog"]')) return;
    event.preventDefault();
    event.stopPropagation();
    exit();
  };
  doc.addEventListener("keydown", keyboard, true);
  return () => doc.removeEventListener("keydown", keyboard, true);
}
