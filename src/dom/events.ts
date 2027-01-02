import type { EditorEventDetailMap } from "~/types/events";

/** Distinguishes editing input from plain events, including input from another window. */
export function isInputEvent(event: Event): event is InputEvent {
  return "inputType" in event && typeof event.inputType === "string";
}

/**
 * Notifies listeners on the host and its ancestors, across shadow boundaries. The event can't be
 * canceled, as it reports something that already happened.
 */
export function dispatchEditorEvent<K extends keyof EditorEventDetailMap>(
  editor: HTMLElement,
  type: K,
  detail: EditorEventDetailMap[K],
) {
  editor.dispatchEvent(new CustomEvent(type, { bubbles: true, composed: true, detail }));
}
