import type { SelectionStep } from "~/types/dom";

/**
 * A supported `beforeinput` edit or command. For user input, text at a caret and line breaks are
 * left to the browser; the editor itself inserts pastes and text that replaces a selection.
 * Commands insert text and sanitized markup themselves.
 */
export type DirectInput =
  | { type: "text"; data?: string }
  | { type: "html"; data: string }
  | { type: "paste"; content: DataTransfer }
  | { type: "drop"; content: DataTransfer }
  | { type: "delete"; step?: SelectionStep }
  | { type: "lineBreak" };

/** An unchanged span at corresponding UTF-16 offsets in the original and updated text. */
export interface TextMatch {
  originalStart: number;
  updatedStart: number;
  length: number;
}

/** Replacement text for a half-open interval in the original text. */
export interface TextChange {
  start: number;
  end: number;
  text: string;
}

/** Text the browser inserted into a single text node, without changing the rest of it. */
export interface TypedText {
  text: Text;
  /** Where the inserted text starts; it ends at the caret. */
  offset: number;
  data: string;
}

/** A text change mapped to a live range in the restored document. */
export interface NativeEdit {
  range: Range;
  text: string;
}

/** Edits in document order and the live caret to restore after replay. */
export interface NativeInputResult {
  edits: NativeEdit[];
  caret: Range | undefined;
}
