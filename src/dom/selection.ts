import { isShadowRoot } from "@/dom/elements";
import type { RangePoint, SavedSelection, SelectionStep } from "~/types/dom";

/** Compares both the DOM container and its text or child offset. */
export function isSamePoint([node, offset]: RangePoint, other: RangePoint) {
  return node === other[0] && offset === other[1];
}

/**
 * Reads the selection's boundaries in the editor's own tree. Browsers retarget the document
 * selection to the shadow host, so editors in a shadow root need composed ranges.
 */
function getSelectionBounds(editor: HTMLElement, selection: Selection): AbstractRange | undefined {
  const root = editor.getRootNode();
  if (isShadowRoot(root)) {
    if (typeof selection.getComposedRanges !== "function") {
      return;
    }
    return selection.getComposedRanges({ shadowRoots: [root] })[0];
  }
  return selection.rangeCount ? selection.getRangeAt(0) : undefined;
}

/** Whether both boundaries of a static or live range lie inside the editor. */
function isWithinEditor(editor: HTMLElement, bounds: AbstractRange) {
  return editor.contains(bounds.startContainer) && editor.contains(bounds.endContainer);
}

/** Returns the selection's boundaries only when both lie inside the editor. */
function getEditorBounds(editor: HTMLElement) {
  const selection = editor.ownerDocument.getSelection();
  const bounds = selection && getSelectionBounds(editor, selection);
  if (!bounds || !isWithinEditor(editor, bounds)) {
    return;
  }
  return { selection, bounds };
}

/** Moves a live Range to static or live boundaries. */
function moveRange(range: Range, bounds: AbstractRange) {
  range.setStart(bounds.startContainer, bounds.startOffset);
  range.setEnd(bounds.endContainer, bounds.endOffset);
  return range;
}

/** Copies static or live boundaries into a new live Range. */
function createLiveRange(doc: Document, bounds: AbstractRange) {
  return moveRange(doc.createRange(), bounds);
}

/** Captures the editor's selection without retaining a Range that later edits would move. */
export function createSavedSelection(editor: HTMLElement): SavedSelection | undefined {
  const current = getEditorBounds(editor);
  if (!current) {
    return;
  }
  const { selection, bounds } = current;
  const start: RangePoint = [bounds.startContainer, bounds.startOffset];
  const end: RangePoint = [bounds.endContainer, bounds.endOffset];
  return selection.direction === "backward"
    ? { anchor: end, focus: start }
    : { anchor: start, focus: end };
}

/** Clones the selection as a live Range when it lies entirely within the editor. */
export function getSelectedRange(editor: HTMLElement) {
  const current = getEditorBounds(editor);
  return current && createLiveRange(editor.ownerDocument, current.bounds);
}

/** Copies a caller's range inside the editor, so editing never moves the caller's own range. */
export function getRangeInEditor(editor: HTMLElement, bounds: AbstractRange) {
  return isWithinEditor(editor, bounds) ? createLiveRange(editor.ownerDocument, bounds) : undefined;
}

/** Copies a caller's range inside the editor, or the selection when no range is given. */
export function getRangeOrSelection(editor: HTMLElement, bounds?: AbstractRange) {
  return bounds ? getRangeInEditor(editor, bounds) : getSelectedRange(editor);
}

/** Infers the original caret for autocorrections delivered without a `beforeinput` event. */
export function getSelectionAtEnd(range?: Range): SavedSelection | undefined {
  if (!range) {
    return;
  }
  const point: RangePoint = [range.endContainer, range.endOffset];
  return { anchor: point, focus: point };
}

/** Clones an explicit selection, using the browser's target range, if any, only for a caret. */
export function getTargetRange(selected: Range, target?: AbstractRange) {
  const range = selected.cloneRange();
  return target && range.collapsed ? moveRange(range, target) : range;
}

/**
 * Extends a collapsed range to a native editing boundary without displacing the user's caret. A
 * command can measure from a range while the selection is elsewhere; that selection is restored
 * too, without its direction.
 */
export function measureSelection(
  editor: HTMLElement,
  selection: Selection,
  range: Range,
  step: SelectionStep,
) {
  const saved = createSavedSelection(editor);
  const elsewhere =
    saved || !selection.rangeCount ? undefined : selection.getRangeAt(0).cloneRange();
  selection.collapse(range.startContainer, range.startOffset);
  try {
    selection.modify("extend", step.direction, step.unit);
    const bounds = getSelectionBounds(editor, selection);
    if (bounds && !bounds.collapsed) {
      // Keep the original anchor even if the browser moved it to an equivalent DOM point.
      if (step.direction === "backward") {
        range.setStart(bounds.startContainer, bounds.startOffset);
      } else {
        range.setEnd(bounds.endContainer, bounds.endOffset);
      }
    }
  } finally {
    if (saved) {
      selection.setBaseAndExtent(...saved.anchor, ...saved.focus);
    } else {
      selection.removeAllRanges();
      if (elsewhere) {
        selection.addRange(elsewhere);
      }
    }
  }
}
