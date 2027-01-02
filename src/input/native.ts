import diff from "fast-diff";
import { getBlockBreakRange, isPlaceholderBreak } from "@/changes/blocks";
import { ATOMIC_CONTENT, BLOCKS, getParentElement, isElement, isTextNode } from "@/dom/elements";
import { restoreMutations } from "@/dom/mutations";
import { isSamePoint, createSavedSelection } from "@/dom/selection";
import type { ContentNode, RangeEdge, RangePoint, SavedSelection } from "~/types/dom";
import type {
  NativeEdit,
  NativeInputResult,
  TextChange,
  TextMatch,
  TypedText,
} from "~/types/input";

const graphemes = new Intl.Segmenter();

/**
 * Browsers swap spaces for no-break spaces to keep them visible, which is not an edit. Insertion
 * markers use `white-space: pre-wrap`, so inserted text needs no such spaces either.
 */
function normalizeSpaces(text: string) {
  return text.replaceAll("\u00a0", " ");
}

/** Checks whether a UTF-16 offset starts a grapheme or marks the end of the text. */
function isBoundary(segments: Intl.Segments, offset: number) {
  const segment = segments.containing(offset);
  return !segment || segment.index === offset;
}

/**
 * Trims partial graphemes from an unchanged span so they stay inside the replacement.
 *
 * @returns The part that is safe to leave untouched in both strings, if any.
 */
function wholeGraphemes(
  match: TextMatch,
  original: Intl.Segments,
  updated: Intl.Segments,
): TextMatch | undefined {
  /** A split must be safe at the corresponding position in both texts. */
  const sharedBoundary = (index: number) =>
    isBoundary(original, match.originalStart + index)
    && isBoundary(updated, match.updatedStart + index);

  let from = 0;
  let to = match.length;
  while (from < to && !sharedBoundary(from)) {
    from++;
  }
  while (to > from && !sharedBoundary(to)) {
    to--;
  }
  if (from === to) {
    return;
  }

  return {
    originalStart: match.originalStart + from,
    updatedStart: match.updatedStart + from,
    length: to - from,
  };
}

/** Tracks matching spans in both texts. A final empty match closes any trailing replacement. */
function* getMatchingSpans(before: string, after: string): Generator<TextMatch> {
  const original = graphemes.segment(before);
  const updated = graphemes.segment(after);
  let originalStart = 0;
  let updatedStart = 0;

  // Diffs per character, then merges fragmented edits into semantically meaningful replacements.
  for (const [operation, text] of diff(before, after, undefined, true)) {
    if (operation === diff.EQUAL) {
      const match = wholeGraphemes(
        { originalStart, updatedStart, length: text.length },
        original,
        updated,
      );
      if (match) {
        yield match;
      }
    }
    if (operation !== diff.INSERT) {
      originalStart += text.length;
    }
    if (operation !== diff.DELETE) {
      updatedStart += text.length;
    }
  }
  yield { originalStart, updatedStart, length: 0 };
}

/**
 * Converts the gaps between unchanged spans into replacements in original-text coordinates.
 * Normalizing spaces keeps every offset, since it replaces single characters.
 */
function createTextChanges(original: string, updated: string, shouldPreserveWhitespace: boolean) {
  const before = normalizeSpaces(original);
  const after = normalizeSpaces(updated);
  const changes: TextChange[] = [];
  let start = 0;
  let replacementStart = 0;

  for (const { originalStart, updatedStart, length } of getMatchingSpans(before, after)) {
    if (start !== originalStart || replacementStart !== updatedStart) {
      const change = {
        start,
        end: originalStart,
        text: after.slice(replacementStart, updatedStart),
      };
      const removed = original.slice(change.start, change.end);
      // Ignore ASCII whitespace only where HTML collapses it.
      if (change.text || shouldPreserveWhitespace || !/^[\t\n\f\r ]+$/.test(removed)) {
        changes.push(change);
      }
    }
    start = originalStart + length;
    replacementStart = updatedStart + length;
  }
  return changes;
}

/**
 * Maps an offset in the text after a set of changes back to the text before them. An offset inside
 * or at the start of a change resolves to after the change's original text.
 */
function getOriginalOffset(changes: TextChange[], offset: number) {
  let shift = 0;
  for (const { start, end, text } of changes) {
    if (offset < start + shift) {
      break;
    }
    if (offset <= start + shift + text.length) {
      return end;
    }
    shift += text.length - (end - start);
  }
  return offset - shift;
}

/** Expresses a second set of changes in the coordinates of the text before the first. */
function composeChanges(first: TextChange[], second: TextChange[]) {
  if (!first.length) {
    return second;
  }
  const mapped = second.map(({ start, end, text }) => ({
    start: getOriginalOffset(first, start),
    end: getOriginalOffset(first, end),
    text,
  }));
  return [...first, ...mapped].toSorted((left, right) => left.start - right.start);
}

/** Finds nodes the browser added and removed again, e.g. a placeholder while dropping. */
function getTransientNodes(editor: HTMLElement, records: MutationRecord[]) {
  const added = new Set<Node>();
  const transient = new Set<Node>();
  records.forEach((record) => {
    if (record.type !== "childList") {
      return;
    }
    record.addedNodes.forEach((node) => added.add(node));
    record.removedNodes.forEach((node) => {
      if (added.has(node) && !editor.contains(node)) {
        transient.add(node);
      }
    });
  });
  return transient;
}

/** Finds the smallest subtree containing all mutation targets still attached to this editor. */
function getAffectedRoot(editor: HTMLElement, records: MutationRecord[]): ContentNode {
  const transient = getTransientNodes(editor, records);
  let root: ContentNode | undefined;
  for (const record of records) {
    const { target } = record;
    if (!editor.contains(target)) {
      continue;
    }
    if (transient.size && record.type === "childList") {
      const nodes = [...record.addedNodes, ...record.removedNodes];
      if (nodes.every((node) => transient.has(node))) {
        continue;
      }
    }
    root ??= isTextNode(target) || isElement(target) ? target : editor;
    while (root.parentElement && !root.contains(target)) {
      root = root.parentElement;
    }
    if (root === editor) {
      return editor;
    }
  }
  return root ?? editor;
}

/** Whether whitespace in this native-edit root is significant, as it is in a <pre>. */
function preservesWhitespace(root: ContentNode) {
  return Boolean(getParentElement(root)?.closest("pre"));
}

/** Captures the text after a collapsed caret before restoring the pre-edit DOM. */
function captureCaret(editor: HTMLElement, root: ContentNode) {
  const saved = createSavedSelection(editor);
  if (!saved || !isSamePoint(saved.anchor, saved.focus) || !root.contains(saved.focus[0])) {
    return;
  }

  const range = root.ownerDocument.createRange();
  range.selectNodeContents(root);
  range.setStart(...saved.focus);
  return { range, suffix: range.toString() };
}

/**
 * Finds the first recorded value of a text root. Earlier records can belong to nodes that have
 * since been detached, so the batch's first record is not necessarily the root's.
 */
function getOriginalText(root: Text, records: MutationRecord[]) {
  return records.find((record) => record.type === "characterData" && record.target === root)
    ?.oldValue;
}

/** Restores the earliest text value or undoes a sequence of DOM changes in reverse order. */
function restoreOriginal(root: ContentNode, records: MutationRecord[]) {
  const text = isTextNode(root) ? getOriginalText(root, records) : undefined;
  if (text === undefined) {
    restoreMutations(records);
  } else {
    root.nodeValue = text;
  }
}

/** Finds DOM nodes left detached by a native structural edit, excluding moved nodes. */
function getRemovedNodes(records: MutationRecord[]) {
  const removed = new Set<Node>();
  records.forEach((record) => {
    if (record.type !== "childList") {
      return;
    }
    record.removedNodes.forEach((node) => removed.add(node));
    record.addedNodes.forEach((node) => removed.delete(node));
  });
  return removed;
}

/**
 * Restores removed atomic nodes and native block joins that a text-only diff cannot see. Block
 * joins are considered when the text diff contains no tracked text changes.
 *
 * @param removed - Nodes the edit removed, restored in place.
 */
function createStructuralEdits(
  editor: HTMLElement,
  removed: Set<Node>,
  shouldIncludeBlockJoins: boolean,
): NativeEdit[] {
  const edits: NativeEdit[] = [];
  for (const node of removed) {
    if (!isElement(node) || !editor.contains(node)) {
      continue;
    }
    if (node.matches(ATOMIC_CONTENT)) {
      const range = node.ownerDocument.createRange();
      range.selectNode(node);
      edits.push({ range, text: "" });
    } else if (shouldIncludeBlockJoins && node.matches(BLOCKS)) {
      const range = getBlockBreakRange(node);
      if (range) {
        edits.push({ range, text: "" });
      }
    }
  }
  return edits;
}

/**
 * Excludes the untouched suffix from the diff so repeated characters inserted by an IME are
 * attributed to the actual caret position rather than the end of the run.
 */
function getEditablePrefix(before: string, after: string, suffix: string) {
  const skip = before.endsWith(suffix) ? suffix.length : 0;
  return {
    original: before.slice(0, before.length - skip),
    updated: after.slice(0, after.length - skip),
  };
}

/**
 * Locates a text offset in the restored subtree.
 *
 * @param edge - At a shared boundary, starts prefer the next node and ends the previous one.
 * @throws Error if the offset exceeds the original subtree's text.
 */
function getTextPoint(root: ContentNode, offset: number, edge: RangeEdge): RangePoint {
  if (isTextNode(root)) {
    return [root, offset];
  }
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let last: Text | undefined;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!isTextNode(node)) {
      continue;
    }
    if (offset < node.length || (edge === "end" && offset === node.length)) {
      return [node, offset];
    }
    offset -= node.length;
    last = node;
  }
  if (offset) {
    throw new Error("Native edit exceeds the original text range");
  }
  return last ? [last, last.length] : [root, 0];
}

/**
 * Finds the removed placeholder breaks that typed text replaced, as typing on an empty last line
 * does. Their lines start at the same text offset as the end of the line before them.
 *
 * @param removed - Nodes the edit removed, restored in place.
 * @returns The breaks by the offset of the text that replaced them.
 */
function getReplacedBreaks(
  editor: HTMLElement,
  root: ContentNode,
  removed: Set<Node>,
  changes: TextChange[],
) {
  const starts = new Set(changes.filter(({ text }) => text).map(({ start }) => start));
  const breaks = new Map<number, HTMLBRElement>();
  const range = root.ownerDocument.createRange();
  removed.forEach((node) => {
    if (!root.contains(node) || !isPlaceholderBreak(editor, node)) {
      return;
    }
    range.setStart(root, 0);
    range.setEndBefore(node);
    const offset = range.toString().length;
    if (starts.has(offset)) {
      breaks.set(offset, node);
    }
  });
  return breaks;
}

/**
 * Maps one replacement to a live range, leaving pure insertions collapsed.
 *
 * @param placeholder - A break the text replaced; the text goes on its line rather than the one
 *   before it.
 */
function createLiveEdit(
  root: ContentNode,
  { start, end, text }: TextChange,
  placeholder?: Node,
): NativeEdit {
  const range = root.ownerDocument.createRange();
  if (placeholder) {
    range.setStartBefore(placeholder);
  } else {
    range.setStart(...getTextPoint(root, start, "start"));
  }
  if (end !== start) {
    range.setEnd(...getTextPoint(root, end, "end"));
  }
  return { range, text };
}

/**
 * Maps the edits and caret into the restored DOM. When the final edit ends at the caret, sharing
 * its range lets the caret follow that edit as the editor replays the changes.
 *
 * @param placeholders - Breaks replaced by the text of the change at their offset.
 */
function createLiveRanges(
  root: ContentNode,
  changes: TextChange[],
  limit: number,
  caret?: Range,
  placeholders = new Map<number, Node>(),
): NativeInputResult {
  const edits = changes.map((change) =>
    createLiveEdit(root, change, change.text ? placeholders.get(change.start) : undefined),
  );
  if (caret && changes.at(-1)?.end === limit) {
    return { edits, caret: edits.at(-1)?.range };
  }
  if (caret) {
    caret.setStart(...getTextPoint(root, limit, "end"));
    caret.collapse(true);
  }
  return { edits, caret };
}

/**
 * Reads a native edit that only inserted text into one text node, as typing at a caret does.
 *
 * @param records - Mutations of the edit in chronological order.
 * @param selection - The selection after the edit; typing leaves the caret after the new text.
 * @returns The node and the inserted text, or undefined for any other edit.
 */
export function parseTypedText(
  records: readonly MutationRecord[],
  selection?: SavedSelection,
): TypedText | undefined {
  const [first] = records;
  const text = first?.target;
  const caret = selection && isSamePoint(selection.anchor, selection.focus) && selection.focus;
  if (!isTextNode(text) || !caret || caret[0] !== text) {
    return;
  }
  if (!records.every(({ type, target }) => type === "characterData" && target === text)) {
    return;
  }

  const [, end] = caret;
  const before = first.oldValue ?? "";
  const after = text.data;
  const offset = end - (after.length - before.length);
  if (offset < 0 || offset >= end) {
    return;
  }
  // The text around the inserted text must be unchanged.
  const unchanged =
    after.startsWith(before.slice(0, offset)) && after.slice(end) === before.slice(offset);
  return unchanged ? { text, offset, data: after.slice(offset, end) } : undefined;
}

/**
 * Restores the DOM before a browser-managed edit and identifies the changes to replay. A move is
 * diffed in two steps, so the dragged text cannot be aligned with its old position.
 *
 * @param records - Mutations of the edit in chronological order.
 * @param split - Index of the first mutation of the second step, if any.
 * @returns Live edits and caret, or undefined for an empty batch or unchanged text node.
 */
export function parseNativeEdits(
  editor: HTMLElement,
  records: MutationRecord[],
  split = 0,
): NativeInputResult | undefined {
  if (!records.length) {
    return;
  }
  const root = getAffectedRoot(editor, records);
  const after = root.textContent ?? "";
  const shouldPreserveWhitespace = preservesWhitespace(root);
  if (isTextNode(root) && getOriginalText(root, records) === after) {
    return;
  }

  const caret = captureCaret(editor, root);
  restoreOriginal(root, split ? records.slice(split) : records);
  const middle = root.textContent ?? "";
  if (split) {
    restoreOriginal(root, records.slice(0, split));
  }
  const before = split ? (root.textContent ?? "") : middle;
  const first = split ? createTextChanges(before, middle, shouldPreserveWhitespace) : [];
  const { original, updated } = getEditablePrefix(middle, after, caret?.suffix ?? "");
  const changes = composeChanges(
    first,
    createTextChanges(original, updated, shouldPreserveWhitespace),
  );
  const limit = getOriginalOffset(first, original.length);
  // Typed text replaces a placeholder break, so the break is kept to hold the text's line.
  const removed = getRemovedNodes(records);
  const placeholders = getReplacedBreaks(editor, root, removed, changes);
  placeholders.forEach((node) => removed.delete(node));
  const result = createLiveRanges(root, changes, limit, caret?.range, placeholders);
  result.edits.push(...createStructuralEdits(editor, removed, changes.length === 0));
  result.edits.sort((left, right) =>
    left.range.compareBoundaryPoints(Range.START_TO_START, right.range),
  );
  return result;
}
