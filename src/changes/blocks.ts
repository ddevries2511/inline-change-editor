import { ATOMIC_CONTENT, BLOCKS, getClosestWithin, isBlankText } from "@/dom/elements";

/** Finds the nearest block containing a range boundary, treating the host as the outermost. */
function getBlockAt(editor: HTMLElement, node: Node) {
  return getClosestWithin(editor, node, BLOCKS) ?? editor;
}

/** Finds the immediately preceding block, ignoring indentation text between blocks. */
function getPreviousBlock(node: Element) {
  for (let sibling = node.previousSibling; sibling; sibling = sibling.previousSibling) {
    if (isBlankText(sibling)) {
      continue;
    }
    return sibling instanceof Element && sibling.matches(BLOCKS) ? sibling : undefined;
  }
}

/** Selects the break between a block and the block before it, as a native join removes it. */
export function getBlockBreakRange(node: Element) {
  const previous = getPreviousBlock(node);
  if (!previous) {
    return;
  }
  const range = node.ownerDocument.createRange();
  range.setStart(previous, previous.childNodes.length);
  range.setEnd(node, 0);
  return range;
}

/** Returns the blocks on either side of a break with at most indentation between them. */
export function getBlockBoundary(editor: HTMLElement, range: Range) {
  const start = getBlockAt(editor, range.startContainer);
  const end = getBlockAt(editor, range.endContainer);
  if (start === end || range.toString().trim()) {
    return;
  }
  if (range.cloneContents().querySelector(`${ATOMIC_CONTENT}, table`)) {
    return;
  }
  return { start, end };
}

/** Collects consecutive sibling blocks before modifying the DOM, skipping indentation whitespace. */
function getBlocksToJoin(editor: HTMLElement, range: Range) {
  const first = getBlockAt(editor, range.startContainer);
  const last = getBlockAt(editor, range.endContainer);
  if (first === last || first.parentNode !== last.parentNode) {
    return;
  }

  const siblings: Element[] = [];
  for (let node = first.nextSibling; node; node = node.nextSibling) {
    if (isBlankText(node)) {
      continue;
    }
    if (!(node instanceof Element) || !node.matches(BLOCKS)) {
      return;
    }
    siblings.push(node);
    if (node === last) {
      return { first, siblings };
    }
  }
}

/**
 * Joins selected blocks into the first one. Moving nodes changes live range boundaries, so restore
 * the end relative to either the moved descendant or its new parent.
 *
 * @param onJoin - Creates an optional marker at each removed block boundary.
 * @returns The number of joined blocks.
 */
export function joinBlocks(
  editor: HTMLElement,
  range: Range,
  onJoin?: (first: Element, block: Element, separator: string) => Node,
) {
  const blocks = getBlocksToJoin(editor, range);
  if (!blocks) {
    return 0;
  }

  const { first, siblings } = blocks;
  const { endContainer, endOffset } = range;
  let joined = 0;
  for (const block of siblings) {
    if (onJoin) {
      const whitespace: Text[] = [];
      for (let node = block.previousSibling; node && node !== first; node = node.previousSibling) {
        if (isBlankText(node)) {
          whitespace.unshift(node);
        }
      }
      const separator = whitespace.map((node) => node.data).join("");
      whitespace.forEach((node) => node.remove());
      first.append(onJoin(first, block, separator));
    }
    const offset = first.childNodes.length;
    first.append(...block.childNodes);
    block.remove();
    joined++;
    if (endContainer === block) {
      range.setEnd(first, offset + endOffset);
      return joined;
    }
  }
  range.setEnd(endContainer, endOffset);
  return joined;
}
