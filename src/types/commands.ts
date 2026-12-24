import type { HistoryAction } from "~/types/history";

/**
 * Deletions at the caret by character, word, visual line or paragraph, like Backspace (`…Backward`)
 * and Delete (`…Forward`). A selection is deleted as a whole.
 */
export type DirectionalDeletion =
  `delete${"Content" | "Word" | "SoftLine" | "HardLine"}${"Backward" | "Forward"}`;

/** Tracked edits, named after the `InputEvent.inputType` of the matching user input. */
export type EditCommand =
  | "insertText"
  | "insertHTML"
  | "insertFromPaste"
  | "deleteContent"
  | DirectionalDeletion;

/** Every command accepted by `executeCommand` and the `ice-command-request` event. */
export type EditorCommand = EditCommand | HistoryAction;

/** Payload and target of a command. Each command ignores the fields it doesn't use. */
export interface CommandOptions {
  /** The text for `insertText`, or the markup for `insertHTML`. */
  data?: string;
  /** The clipboard payload for `insertFromPaste`. */
  dataTransfer?: DataTransfer;
  /**
   * Content within the host to edit instead of the selection, which then stays in place. A
   * collapsed range marks the caret for insertions and directional deletions.
   */
  range?: AbstractRange;
}
