import { deletePlaceholderBreak, getAdjacentBlock, getSplitBlocks } from "@/changes/blocks";
import {
  createMarker,
  finalizeMarker,
  getBlockBreakSelector,
  getMarkerAt,
  getMergeCandidate,
  splitMarker,
  updateMarkerMetadata,
} from "@/changes/markers";
import { BLOCKS, getClosestWithin, isBRElement, isTextNode } from "@/dom/elements";
import type { InsertionContent, MarkerContext } from "~/types/changes";
import type { TypedText } from "~/types/input";

/**
 * Tracks the block break that a native paragraph split inserted before the caret's block with an
 * empty marker at the end of the block before it. The marker goes before a trailing break, which
 * keeps an empty block editable.
 *
 * @param records - Mutations of the split.
 * @returns Whether a split was found and marked.
 */
export function markBlockBreak(
  context: MarkerContext,
  caret: Node,
  records: readonly MutationRecord[],
) {
  const blocks = getSplitBlocks(context.editor, caret, records);
  if (!blocks) {
    return false;
  }
  const { first, second } = blocks;
  const marker = createMarker(context, "ins");
  marker.dataset.iceBlockTag = second.localName;
  first.insertBefore(marker, isBRElement(first.lastChild) ? first.lastChild : null);
  updateMarkerMetadata(context, marker);
  return true;
}

/**
 * Removes the current author's block-break insertions that no longer precede a block, as when Enter
 * in an empty list item leaves the list and the item the break created is replaced by a block after
 * the list. List structure is not tracked, so neither is that break.
 *
 * @returns Whether a break was removed.
 */
export function removeOrphanedBlockBreaks({ editor, config }: MarkerContext) {
  const selector = getBlockBreakSelector(config.markers, "ins");
  const orphans = [...editor.querySelectorAll<HTMLElement>(selector)].filter((marker) => {
    const block = getClosestWithin(editor, marker, BLOCKS);
    return marker.dataset.userId === config.user.id && (!block || !getAdjacentBlock(block, false));
  });
  orphans.forEach((marker) => marker.remove());
  return orphans.length > 0;
}

/**
 * Moves the insertion point outside deletions and other authors' changes. A block-break insertion
 * is empty, so the point moves before it instead of splitting it.
 *
 * @returns The current user's insertion if it can be extended, otherwise null.
 */
function prepareInsertion(context: MarkerContext, range: Range) {
  deletePlaceholderBreak(range.startContainer);
  const blockBreak = getMarkerAt(context, range.startContainer, "ins");
  if (blockBreak?.dataset.iceBlockTag) {
    range.setStartBefore(blockBreak);
    range.collapse(true);
  }
  const deletion = getMarkerAt(context, range.startContainer, "del");
  const insertion = getMarkerAt(context, range.startContainer, "ins");
  if (!deletion && insertion?.dataset.userId === context.config.user.id) {
    return insertion;
  }

  const enclosing = deletion ?? insertion;
  if (enclosing) {
    splitMarker(context, range, enclosing);
  }
  return null;
}

/** Places new content in a tracked insertion at the prepared caret. */
function createInsertionMarker(context: MarkerContext, range: Range, content: InsertionContent) {
  const marker = createMarker(context, "ins");
  marker.append(content);
  range.insertNode(marker);
  return finalizeMarker(context, marker, "ins");
}

/** Anchors the caret after the inserted content before normalization merges text nodes. */
function finishInsertion(range: Range, marker: HTMLElement, after: Node) {
  range.setStartAfter(after);
  range.collapse(true);
  marker.normalize();
}

/**
 * Extends the current user's insertion in place or marks a new insertion.
 *
 * @param range - Insertion point, collapsed after the new content on completion.
 * @throws Error if the fragment is empty, leaving no node to place the caret after.
 */
export function insertContent(context: MarkerContext, range: Range, content: InsertionContent) {
  const last = isTextNode(content) ? content : content.lastChild;
  if (!last) {
    throw new Error("Cannot insert an empty fragment");
  }

  const insertion = prepareInsertion(context, range);
  if (insertion) {
    range.insertNode(content);
    updateMarkerMetadata(context, insertion);
    finishInsertion(range, insertion, last);
    return;
  }

  const marker = createInsertionMarker(context, range, content);
  finishInsertion(range, marker, last === marker.lastChild ? marker : last);
}

/**
 * Moves text typed at the start of a text node into the author's insertion right before it, as a
 * replay would merge it there. Firefox types there after a new insertion. Removing the text from
 * its node also leaves the caret after it, without setting the selection.
 */
function appendToPrecedingInsertion(context: MarkerContext, { text, offset, data }: TypedText) {
  const insertion = getMergeCandidate(context, text.previousSibling, "ins");
  const edge = insertion?.lastChild;
  // A replay would also remove the node if no text remained in it.
  if (!insertion || !isTextNode(edge) || offset || data.length === text.length) {
    return false;
  }

  // Like a replay, store the no-break spaces that browsers type as spaces, as insertions keep
  // spaces visible themselves.
  edge.appendData(data.replaceAll("\u00a0", " "));
  text.deleteData(0, data.length);
  updateMarkerMetadata(context, insertion);
  return true;
}

/**
 * Tracks text the browser typed into the current author's insertion, or right after it, as it
 * stands. Typing there is common, and the result equals a replay of the edit, which would also make
 * the browser lay out the page again to restore the caret.
 *
 * @returns Whether the text is tracked; otherwise the edit has to be replayed.
 */
export function adoptTypedText(context: MarkerContext, typed: TypedText) {
  if (getMarkerAt(context, typed.text, "del")) {
    return false;
  }
  const insertion = getMarkerAt(context, typed.text, "ins");
  if (!insertion) {
    return appendToPrecedingInsertion(context, typed);
  }

  // A replay would turn typed no-break spaces into spaces, which can't be done in place
  // without moving the caret. Text typed into an empty block-break marker belongs beside it.
  if (
    insertion.dataset.userId !== context.config.user.id
    || insertion.dataset.iceBlockTag
    || typed.data.includes("\u00a0")
  ) {
    return false;
  }
  updateMarkerMetadata(context, insertion);
  return true;
}
