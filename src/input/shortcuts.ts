import type { HistoryAction } from "~/types/history";

/** Apple platforms use Command for editing shortcuts; Control+Z is not undo there. */
function usesCommandKey() {
  return /^(mac|iphone|ipad|ipod)/i.test(navigator.platform);
}

/**
 * Reads the letter of a shortcut. Latin layouts (including AZERTY and Dvorak) report it as `key`;
 * other layouts report their own character, so fall back to the physical key.
 */
function shortcutLetter({ key, code }: KeyboardEvent) {
  if (/^[a-z]$/i.test(key)) {
    return key.toLowerCase();
  }
  return /^Key[A-Z]$/.test(code) ? code.slice(3).toLowerCase() : undefined;
}

/** Maps editor shortcuts even when a canceled native edit left the browser's history empty. */
export function historyShortcut(event: KeyboardEvent): HistoryAction | undefined {
  const command = usesCommandKey();
  const modifier = command ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (event.altKey || !modifier) {
    return;
  }
  const letter = shortcutLetter(event);
  if (letter === "z") {
    return event.shiftKey ? "historyRedo" : "historyUndo";
  }
  if (letter === "y" && !command && !event.shiftKey) {
    return "historyRedo";
  }
}
