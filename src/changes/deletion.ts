import { deletePlaceholderBreak, getBlockBoundary, joinBlocks } from "@/changes/blocks";
import {
  createChangeId,
  createMarker,
  finalizeMarker,
  getMarkerSelector,
  getMergeCandidate,
  getTrailingBlockBreak,
  splitMarker,
  updateMarkerMetadata,
} from "@/changes/markers";
import {
  crossesCell,
  getClosestWithin,
  getInlineParts,
  hasContent,
  isElement,
  isTextNode,
  normalizeText,
} from "@/dom/elements";
import { applyInReverse } from "@/dom/mutations";
import { getTargetRange, measureSelection } from "@/dom/selection";
import type { MarkerContext } from "~/types/changes";
import type { InlinePart, SelectionStep, TextPart } from "~/types/dom";

/** A caret between siblings can also sit at the edge of the neighboring text node. */
function getAdjacentNode(
  { startContainer, startOffset }: Range,
  isBackward: boolean,
): ChildNode | null {
  if (isTextNode(startContainer)) {
    if (startOffset !== (isBackward ? 0 : startContainer.length)) {
      return null;
    }
    return isBackward ? startContainer.previousSibling : startContainer.nextSibling;
  }
  return startContainer.childNodes.item(isBackward ? startOffset - 1 : startOffset);
}

/**
 * Skips a run of sibling deletions, so the browser measures from live content. This saves measuring
 * a character inside every marker, and Firefox measures no word or paragraph right next to a hidden
 * marker.
 */
function skipAdjacentDeletions(range: Range, isBackward: boolean, selector: string) {
  let node = getAdjacentNode(range, isBackward);
  let last: Element | undefined;
  while (isElement(node) && node.matches(selector)) {
    last = node;
    node = isBackward ? node.previousSibling : node.nextSibling;
  }
  if (last) {
    range.selectNode(last);
    range.collapse(isBackward);
  }
}

/**
 * Trims a deletion from the measured edge. Only measure again if no live content remains, starting
 * at the far edge so the browser never measures the same deletion twice.
 */
function trimDeletion(editor: HTMLElement, range: Range, isBackward: boolean, selector: string) {
  const edge = isBackward ? range.startContainer : range.endContainer;
  const deleted = getClosestWithin(editor, edge, selector);
  if (!deleted) {
    return false;
  }
  if (isBackward) {
    range.setStartAfter(deleted);
  } else {
    range.setEndBefore(deleted);
  }
  if (!range.collapsed) {
    return false;
  }
  range.selectNode(deleted);
  range.collapse(isBackward);
  return true;
}

/**
 * Uses the browser's deletion boundaries, skipping content already marked as deleted.
 *
 * @param step - A deletion from the caret; without it, the selection is deleted.
 * @param selected - The selection or a command's range.
 * @param native - The browser's own deletion range for a caret, if any.
 * @returns The range to delete, a collapsed range to ignore the deletion, or null to let the
 *   browser join blocks at its original target.
 */
export function getDeletionRange(
  context: MarkerContext,
  step: SelectionStep | undefined,
  selection: Selection,
  selected: Range,
  native?: AbstractRange,
) {
  const target = getTargetRange(selected, native);
  if (!selected.collapsed || !step) {
    return target;
  }

  const isBackward = step.direction === "backward";
  const selector = getMarkerSelector(context.config.markers, "del");
  do {
    if (target.collapsed) {
      skipAdjacentDeletions(target, isBackward, selector);
      measureSelection(context.editor, selection, target, step);
    }
  } while (!target.collapsed && trimDeletion(context.editor, target, isBackward, selector));
  // Like the browser, never join a table cell with its neighbour; the caret stays in place.
  if (crossesCell(target)) {
    return selected;
  }
  const boundary = getBlockBoundary(context.editor, target);
  if (!boundary) {
    return target;
  }

  const { start, end } = boundary;
  if (start.nextElementSibling !== end) {
    return null;
  }

  // Same-tag joins otherwise leave only an untracked structural mutation.
  // Select only the break, even when the browser's target starts inside a trailing deletion.
  target.setStart(start, start.childNodes.length);
  target.setEnd(end, 0);
  return target;
}

/** Returns the node whose enclosing markers apply to a part: its text or the element's parent. */
function getPartContainer(part: InlinePart): Node {
  return isElement(part) ? (part.parentNode ?? part) : part.text;
}

/** Collapses a range at the start or end of a part. */
function collapseAt(range: Range, part: InlinePart, isAtStart: boolean) {
  if (!isElement(part)) {
    range.setStart(part.text, isAtStart ? part.start : part.end);
  } else if (isAtStart) {
    range.setStartBefore(part);
  } else {
    range.setStartAfter(part);
  }
  range.collapse(true);
}

/** Deletes the author's own inserted content; `shouldKeepEmpty` keeps a replacement marker. */
function deleteFromOwnInsertion(
  context: MarkerContext,
  part: InlinePart,
  insertion: HTMLElement,
  shouldKeepEmpty: boolean,
) {
  if (isElement(part)) {
    part.remove();
  } else {
    part.text.deleteData(part.start, part.end - part.start);
  }
  if (!hasContent(insertion) && !shouldKeepEmpty) {
    insertion.remove();
  } else {
    updateMarkerMetadata(context, insertion);
  }
}

/**
 * Splits another author's insertion at both edges of a part, so the attribution of the selected
 * middle is preserved inside the new deletion.
 *
 * @param range - Reused for every split, as each live range slows down later DOM changes.
 * @returns The middle marker.
 */
function insertedPart(
  context: MarkerContext,
  part: InlinePart,
  insertion: HTMLElement,
  range: Range,
) {
  collapseAt(range, part, false);
  splitMarker(context, range, insertion);
  collapseAt(range, part, true);
  const middle = splitMarker(context, range, insertion);
  if (!isElement(middle)) {
    throw new Error("Expected the inserted part in a marker");
  }
  return middle;
}

/**
 * Moves a prefix or suffix into an adjacent deletion in place. Reusing the two text nodes avoids
 * saving a new copy of the remaining word for every Delete or Backspace in a run. Whole-node
 * deletions use the normal merge path because they can join two markers.
 */
function extendTextDeletion(context: MarkerContext, { text, start, end }: TextPart) {
  const isPrefix = start === 0;
  const isSuffix = end === text.length;
  if (isPrefix === isSuffix) {
    return;
  }

  const marker = getMergeCandidate(
    context,
    isPrefix ? text.previousSibling : text.nextSibling,
    "del",
  );
  if (!marker) {
    return;
  }
  const edge = isPrefix ? marker.lastChild : marker.firstChild;
  if (!isTextNode(edge)) {
    return;
  }

  edge.insertData(isPrefix ? edge.length : 0, text.substringData(start, end - start));
  text.deleteData(start, end - start);
  updateMarkerMetadata(context, marker);
  return marker;
}

/** Splits the selected text off its node where the selection ends inside it. */
function selectedText({ text, start, end }: TextPart) {
  if (end < text.length) {
    text.splitText(end);
  }
  return start ? text.splitText(start) : text;
}

/**
 * Moves adjacent parts into a marker in place. Unlike `Range.surroundContents()`, it copies no text
 * and splits a text node only where the selection ends inside it; the text before the parts stays
 * in the original node. Filling the marker before inserting it saves a DOM change, which Firefox
 * handles slowly in a focused editor.
 */
function wrapParts(run: InlinePart[], marker: HTMLElement) {
  const nodes = run.map((part) => (isElement(part) ? part : selectedText(part)));
  const [first] = nodes;
  const parent = first.parentNode;
  const next = nodes.at(-1)?.nextSibling ?? null;
  marker.append(...nodes);
  parent?.insertBefore(marker, next);
}

/** Wraps adjacent selected pieces in one deletion without removing their original content. */
function createDeletionMarker(context: MarkerContext, run: InlinePart[], changeId?: string) {
  const [part] = run;
  const extended =
    run.length === 1 && !isElement(part) ? extendTextDeletion(context, part) : undefined;
  if (extended) {
    return extended;
  }

  const marker = createMarker(context, "del");
  wrapParts(run, marker);
  return finalizeMarker(context, marker, "del", changeId);
}

/** Returns the node a part lies in: its text node, or the element itself. */
function getPartNode(part: InlinePart) {
  return isElement(part) ? part : part.text;
}

/** Whether a part ends exactly where the next one starts, between two sibling nodes. */
function adjoins(left: InlinePart, right: InlinePart) {
  return (
    getPartNode(left).nextSibling === getPartNode(right)
    && (isElement(left) || left.end === left.text.length)
    && (isElement(right) || right.start === 0)
  );
}

/**
 * Groups adjacent live parts outside insertions, which a single marker can wrap. Marking them one
 * at a time would merge them too, but with several DOM changes for each part.
 *
 * @returns Runs in document order; parts in an insertion each form their own run.
 */
function getDeletionRuns(
  { editor, config }: MarkerContext,
  parts: InlinePart[],
  insertion: string,
) {
  const deletion = getMarkerSelector(config.markers, "del");
  const runs: InlinePart[][] = [];
  parts.forEach((part) => {
    const container = getPartContainer(part);
    if (getClosestWithin(editor, container, deletion)) {
      return;
    }
    const run = runs.at(-1);
    const previous = run?.at(-1);
    // Adjacent siblings share their ancestors, so the whole run lies outside insertions.
    const plain =
      previous && adjoins(previous, part) && !getClosestWithin(editor, container, insertion);
    if (run && plain) {
      run.push(part);
    } else {
      runs.push([part]);
    }
  });
  return runs;
}

/**
 * Removes the current author's pending block-break insertion from the end of a block, so deleting
 * that break cancels it rather than marking it deleted.
 *
 * @returns Whether a break was removed.
 */
function cancelOwnBlockBreak({ config }: MarkerContext, block: Element) {
  const marker = getTrailingBlockBreak(config.markers, block);
  if (!marker || marker.dataset.userId !== config.user.id) {
    return false;
  }
  marker.remove();
  return true;
}

/**
 * Deletes inline pieces right to left, so editing a part never moves the parts before it. Browsers
 * update every live range on each DOM change until it is garbage collected, so the parts are static
 * and only the caret and a reused scratch range are live.
 *
 * @param range - Collapsed to the new caret on completion.
 * @param step - A forward deletion leaves the caret after the deleted content.
 * @param isReplacing - Keep the first insertion available for replacement content.
 */
export function deleteContent(
  context: MarkerContext,
  range: Range,
  step: SelectionStep | undefined,
  isReplacing: boolean,
) {
  // Sibling blocks crossed by the range are joined first, so the parts can be wrapped inline.
  const blockChangeId = createChangeId();
  const joined = joinBlocks(context.editor, range, (first, block, separator) => {
    if (cancelOwnBlockBreak(context, first)) {
      deletePlaceholderBreak(first);
      deletePlaceholderBreak(block);
      return;
    }
    const marker = createMarker(context, "del");
    marker.dataset.iceBlockTag = block.localName;
    marker.dataset.iceBlockSeparator = separator;
    marker.dataset.iceBlockAttributes = JSON.stringify(
      Array.from(block.attributes, ({ name, value }) => [name, value]),
    );
    updateMarkerMetadata(context, marker, blockChangeId);
    return marker;
  });
  const selector = getMarkerSelector(context.config.markers, "ins");
  const runs = getDeletionRuns(context, getInlineParts(range), selector);
  if (!runs.length) {
    range.collapse(true);
    return;
  }
  const isForward = !isReplacing && step?.direction === "forward";
  const caretRun = isForward ? runs.at(-1) : runs[0];
  const changeId = joined ? blockChangeId : runs.length > 1 ? createChangeId() : undefined;
  const doc = context.editor.ownerDocument;
  const caret = doc.createRange();
  const scratch = doc.createRange();

  applyInReverse(runs, (run) => {
    const [part] = run;
    const insertion =
      run.length > 1 ? null : getClosestWithin(context.editor, getPartContainer(part), selector);
    if (insertion?.dataset.userId === context.config.user.id) {
      // The caret follows the removed content, also if its marker is removed with it.
      if (run === caretRun) {
        collapseAt(caret, part, true);
      }
      deleteFromOwnInsertion(context, part, insertion, isReplacing && run === caretRun);
      return;
    }

    const target = insertion ? [insertedPart(context, part, insertion, scratch)] : run;
    const deletion = createDeletionMarker(context, target, changeId);
    if (run === caretRun) {
      caret.selectNode(deletion);
    }
    normalizeText(deletion, scratch);
  });
  caret.collapse(!isForward && !isReplacing);
  range.setStart(caret.startContainer, caret.startOffset);
  range.collapse(true);
}
