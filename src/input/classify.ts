import { createHtmlContent, createPasteContent } from "@/clipboard/paste";
import type { InsertionContent } from "~/types/changes";
import type { CommandOptions } from "~/types/commands";
import type { SelectionStep } from "~/types/dom";
import type { HistoryAction } from "~/types/history";
import type { DirectInput } from "~/types/input";

/** Matches native undo/redo requests from browser menus and other input devices. */
export function isHistoryAction(inputType: string): inputType is HistoryAction {
  return inputType === "historyUndo" || inputType === "historyRedo";
}

/** Text insertions the browser applies itself at a caret; the result is diffed afterwards. */
const TEXT_INPUTS = new Set(["insertText", "insertTranspose", "insertFromYank"]);

/** Insertions whose HTML payload must pass through the paste sanitizer. */
const PASTE_INPUTS = new Set(["insertFromPaste", "insertFromPasteAsQuotation", "insertFromDrop"]);

/** Drag and drop moves content between positions the browser resolves itself. */
const DRAG_INPUTS = new Set(["deleteByDrag", "insertFromDrop"]);

/**
 * Leaves composition, autocorrect, drag and drop and non-cancelable edits entirely to the browser,
 * so their result can be diffed afterwards.
 */
export function shouldDiffNativeInput({ inputType, isComposing, cancelable }: InputEvent) {
  return (
    isComposing
    || inputType.includes("Composition")
    || inputType === "insertReplacementText"
    || DRAG_INPUTS.has(inputType)
    || (!cancelable && (TEXT_INPUTS.has(inputType) || inputType.startsWith("delete")))
  );
}

/** Deletions measured from the caret like Backspace (`…Backward`) and Delete (`…Forward`). */
const DIRECTIONAL_DELETION = /^delete(Content|Word|SoftLine|HardLine)(Backward|Forward)$/;

/** Native selection units of the directional deletions. */
const DELETION_UNITS = new Map<string, SelectionStep["unit"]>([
  ["Content", "character"],
  ["Word", "word"],
  ["SoftLine", "lineboundary"],
  ["HardLine", "paragraphboundary"],
]);

/** Reads how far a directional deletion reaches from the caret; others delete the selection. */
export function parseDeletionStep(inputType: string): SelectionStep | undefined {
  const [, name = "", direction] = DIRECTIONAL_DELETION.exec(inputType) ?? [];
  const unit = DELETION_UNITS.get(name);
  if (unit) {
    return { unit, direction: direction === "Backward" ? "backward" : "forward" };
  }
}

/**
 * Classifies supported edits without reading clipboard content before cancellation. WebKit, for
 * example, reports a transpose as `insertText` with a `DataTransfer` payload. Formatting and list
 * commands (`format*`, `insertOrderedList`, …) are not tracked.
 */
export function parseDirectInput({
  inputType,
  data,
  dataTransfer,
}: InputEvent): DirectInput | undefined {
  if (TEXT_INPUTS.has(inputType)) {
    return { type: "text", data: data || dataTransfer?.getData("text/plain") || undefined };
  }
  if (PASTE_INPUTS.has(inputType) && dataTransfer) {
    return { type: inputType === "insertFromDrop" ? "drop" : "paste", content: dataTransfer };
  }
  if (inputType.startsWith("delete")) {
    return { type: "delete", step: parseDeletionStep(inputType) };
  }
  if (inputType === "insertParagraph" || inputType === "insertLineBreak") {
    return { type: "lineBreak" };
  }
}

/**
 * Reads the edit a command requests, or undefined for an unknown command or a missing payload.
 * Unlike user input, insertions at a caret are applied by the editor, as no browser edit follows to
 * diff.
 */
export function parseCommandInput(
  command: string,
  { data, dataTransfer }: CommandOptions,
): DirectInput | undefined {
  if (command === "insertText") {
    return data ? { type: "text", data } : undefined;
  }
  if (command === "insertHTML") {
    return data ? { type: "html", data } : undefined;
  }
  if (command === "insertFromPaste") {
    return dataTransfer ? { type: "paste", content: dataTransfer } : undefined;
  }
  const step = parseDeletionStep(command);
  if (command === "deleteContent" || step) {
    return { type: "delete", step };
  }
}

/** Builds the content that replaces a selection in the editor's document. */
export function createInputContent(
  doc: Document,
  input: DirectInput,
): InsertionContent | undefined {
  if (input.type === "paste" || input.type === "drop") {
    return createPasteContent(doc, input.content);
  }
  if (input.type === "html") {
    return createHtmlContent(doc, input.data);
  }
  if (input.type === "text" && input.data) {
    return doc.createTextNode(input.data);
  }
}
