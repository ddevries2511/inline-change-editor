import {
  createMarker,
  finalizeMarker,
  getMarkerAt,
  getMergeCandidate,
  splitMarker,
  updateMarkerMetadata,
} from "@/changes/markers";
import { isBRElement, isTextNode } from "@/dom/elements";
import type { InsertionContent, MarkerContext } from "~/types/changes";
import type { TypedText } from "~/types/input";

/** Removes the lone break browsers use to keep an empty block editable. */
function deletePlaceholderBreak(container: Node) {
  if (container.childNodes.length === 1 && isBRElement(container.firstChild)) {
    container.firstChild.remove();
  }
}

/**
 * Moves the insertion point outside deletions and other authors' changes.
 *
 * @returns The current user's insertion if it can be extended, otherwise null.
 */
function prepareInsertion(context: MarkerContext, range: Range) {
  deletePlaceholderBreak(range.startContainer);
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
  // without moving the caret.
  if (insertion.dataset.userId !== context.config.user.id || typed.data.includes("\u00a0")) {
    return false;
  }
  updateMarkerMetadata(context, insertion);
  return true;
}
