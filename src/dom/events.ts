import type { EditorEventDetailMap } from "~/types/events";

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
