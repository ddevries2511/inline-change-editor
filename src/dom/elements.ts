import type { ContentContainer, InlinePart } from "~/types/dom";

/** Inline content selected as a whole rather than by text offsets, including widgets. */
export const ATOMIC_CONTENT =
  'img, source, video, audio, canvas, br, hr, [contenteditable="false" i]';

/** Block boundaries recognized when joining selections and flattening pasted HTML. */
export const BLOCKS = "p, div, li, h1, h2, h3, h4, h5, h6, blockquote, pre";

/** Structural containers that are layout blocks for paste and whitespace, but not join targets. */
export const STRUCTURAL_BLOCKS =
  "dl, dt, dd, figure, figcaption, details, summary, address, article, aside, main, nav, section, header, footer";

/** Table parts that must stay in place to preserve the grid of a partially deleted table. */
export const TABLE_GRID = "colgroup, col, thead, tbody, tfoot, tr, th, td";

/**
 * Elements laid out on their own lines or in table cells, between which indentation is not
 * rendered.
 */
export const LAYOUT = `${BLOCKS}, ${STRUCTURAL_BLOCKS}, picture, source, ol, ul, hr, table, caption, ${TABLE_GRID}`;

/** Text that HTML collapses entirely. Unlike `\s`, it excludes no-break and other Unicode spaces. */
const BLANK_TEXT = /^[\t\n\f\r ]*$/;

/** Table cells and captions, whose contents deleting never joins with their surroundings. */
const CELLS = "td, th, caption";

/** Identifies text nodes regardless of which window created them. */
export function isTextNode(node: Node | null | undefined): node is Text {
  return node?.nodeType === Node.TEXT_NODE;
}

/** Identifies elements across windows, excluding the text slices in an inline selection. */
export function isElement(node: Node | InlinePart | null): node is Element {
  return node !== null && "nodeType" in node && node.nodeType === Node.ELEMENT_NODE;
}

/** Distinguishes HTML from SVG and MathML, including in detached paste fragments. */
export function isHTMLElement(node: Node | null): node is HTMLElement {
  return isElement(node) && node.namespaceURI === "http://www.w3.org/1999/xhtml";
}

/** Matches an HTML line break in any document. */
export function isBRElement(node: Node | null): node is HTMLBRElement {
  return isHTMLElement(node) && node.localName === "br";
}

/** Identifies document fragments, including shadow roots, across windows. */
export function isDocumentFragment(node: Node | null | undefined): node is DocumentFragment {
  return node?.nodeType === Node.DOCUMENT_FRAGMENT_NODE;
}

/** Only a shadow root has a host among document fragments. */
export function isShadowRoot(node: Node): node is ShadowRoot {
  return isDocumentFragment(node) && "host" in node;
}

/** Returns the element at a range boundary, using its parent for non-element nodes. */
export function getParentElement(node: Node) {
  return isElement(node) ? node : node.parentElement;
}

/** Finds the closest element around a node that matches a selector, if it is in the editor. */
export function getClosestWithin(editor: HTMLElement, node: Node, selector: string) {
  const element = getParentElement(node)?.closest<HTMLElement>(selector);
  return element && editor.contains(element) ? element : null;
}

/** Matches text that HTML collapses entirely, such as source indentation between blocks. */
export function isBlankText(node: Node | null): node is Text {
  return isTextNode(node) && BLANK_TEXT.test(node.data);
}

/** Returns the table cell or caption containing a node, if any. */
function getCellOf(node: Node) {
  return getParentElement(node)?.closest(CELLS) ?? null;
}

/** Whether a range's ends lie in different table cells, or only one of them in a cell. */
export function crossesCell(range: Range) {
  return getCellOf(range.startContainer) !== getCellOf(range.endContainer);
}

/** Treats media and breaks as content even when a fragment or marker has no text. */
export function hasContent(node: ContentContainer) {
  // Stops at the first text, where `textContent` would concatenate all of it.
  const text = node.ownerDocument.createTreeWalker(node, NodeFilter.SHOW_TEXT, (child) =>
    child.nodeValue ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP,
  );
  return Boolean(text.nextNode() || node.querySelector(ATOMIC_CONTENT));
}

/**
 * Merges adjacent text nodes like `Node.normalize()`, but each run of them among the element's
 * children with a single change: Firefox recomputes text offsets after every DOM change in a
 * focused editor, so merging many nodes one at a time is slow there.
 *
 * @param range - Reused to remove the merged nodes, as every live range slows down DOM changes.
 */
export function normalizeText(element: Element, range: Range) {
  for (let node = element.firstChild; node; node = node.nextSibling) {
    let last = node;
    while (isTextNode(last) && isTextNode(last.nextSibling)) {
      last = last.nextSibling;
    }
    if (last === node || !isTextNode(node)) {
      continue;
    }

    range.setStartAfter(node);
    range.setEndAfter(last);
    node.appendData(range.toString());
    range.deleteContents();
  }
  element.normalize();
}

/** Matches source indentation next to blocks or table parts, which is markup rather than content. */
export function isLayoutWhitespace(node: Node) {
  return (
    isBlankText(node)
    && [node.previousSibling, node.nextSibling].some(
      (sibling) => isElement(sibling) && sibling.matches(LAYOUT),
    )
  );
}

/** Returns the child of `ancestor` on the path to `node`, or null if `node` lies outside it. */
function getChildToward(ancestor: Node, node: Node) {
  for (let child: Node | null = node; child; child = child.parentNode) {
    if (child.parentNode === ancestor) {
      return child;
    }
  }
  return null;
}

/** Finds the first child that a range intersects, in a node that the range intersects. */
function getFirstIntersectingChild(node: Node, { startContainer, startOffset }: Range) {
  if (node !== startContainer) {
    return getChildToward(node, startContainer) ?? node.firstChild;
  }
  return node.childNodes.item(startOffset);
}

/** Finds the last child that a range intersects, in a node that the range intersects. */
function getLastIntersectingChild(node: Node, { endContainer, endOffset }: Range) {
  if (node !== endContainer) {
    return getChildToward(node, endContainer) ?? node.lastChild;
  }
  return endOffset ? node.childNodes.item(endOffset - 1) : null;
}

/**
 * Walks only intersecting descendants and treats each atomic element as a leaf. Indentation between
 * blocks or table parts is skipped, as a marker there would be invalid table markup. The children
 * between the first and last intersecting child intersect too, so they are found from the range's
 * boundaries: testing each child takes time proportional to its index in some browsers.
 */
function collectInlineParts(node: Node, range: Range, parts: InlinePart[]) {
  if (isLayoutWhitespace(node)) {
    return;
  }
  const { startContainer, startOffset, endContainer, endOffset } = range;
  if (isTextNode(node)) {
    const start = node === startContainer ? startOffset : 0;
    const end = node === endContainer ? endOffset : node.length;
    if (start < end) {
      parts.push({ text: node, start, end });
    }
    return;
  }
  if (isElement(node) && node.matches(ATOMIC_CONTENT)) {
    parts.push(node);
    return;
  }
  // A range collapsed between two children intersects neither.
  if (node === startContainer && node === endContainer && startOffset >= endOffset) {
    return;
  }

  const last = getLastIntersectingChild(node, range);
  if (!last) {
    return;
  }
  for (let child = getFirstIntersectingChild(node, range); child; child = child.nextSibling) {
    collectInlineParts(child, range, parts);
    if (child === last) {
      return;
    }
  }
}

/**
 * Splits a selection into the text and atomic content it covers.
 *
 * @returns Parts in document order that can be wrapped without splitting formatting.
 */
export function getInlineParts(range: Range) {
  const parts: InlinePart[] = [];
  collectInlineParts(range.commonAncestorContainer, range, parts);
  return parts;
}
