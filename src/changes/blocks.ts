import {
  ATOMIC_CONTENT,
  BLOCKS,
  getClosestWithin,
  isBlankText,
  isBRElement,
  isElement,
} from "@/dom/elements";

/** Finds the nearest block containing a range boundary, treating the host as the outermost. */
function getBlockAt(editor: HTMLElement, node: Node) {
  return getClosestWithin(editor, node, BLOCKS) ?? editor;
}

/** Finds the immediately preceding or following block, ignoring indentation text between blocks. */
export function getAdjacentBlock(node: Element, isBackward: boolean) {
  const step = (sibling: Node) => (isBackward ? sibling.previousSibling : sibling.nextSibling);
  for (let sibling = step(node); sibling; sibling = step(sibling)) {
    if (isBlankText(sibling)) {
      continue;
    }
    return isElement(sibling) && sibling.matches(BLOCKS) ? sibling : undefined;
  }
}

/** Removes the lone break browsers use to keep an empty block editable. */
export function deletePlaceholderBreak(container: Node) {
  if (container.childNodes.length === 1 && isBRElement(container.firstChild)) {
    container.firstChild.remove();
  }
}

/** Whether only ignored nodes follow a node up to its block. */
function isFollowedOnlyBy(block: Node, node: Node, isIgnored: (sibling: Node) => boolean) {
  for (
    let current: Node | null = node;
    current && current !== block;
    current = current.parentNode
  ) {
    for (let sibling = current.nextSibling; sibling; sibling = sibling.nextSibling) {
      if (!isIgnored(sibling)) {
        return false;
      }
    }
  }
  return true;
}

/** Whether a node ends its block, before at most indentation and trailing breaks. */
export function isAtBlockEnd(block: Element, node: Node) {
  return isFollowedOnlyBy(block, node, (sibling) => isBlankText(sibling) || isBRElement(sibling));
}

/**
 * Whether a break only keeps the empty last line of its block open. Browsers replace such a break
 * with the text typed on that line.
 */
export function isPlaceholderBreak(editor: HTMLElement, node: Node): node is HTMLBRElement {
  if (!isBRElement(node) || (node.previousSibling && !isBRElement(node.previousSibling))) {
    return false;
  }
  return isFollowedOnlyBy(getBlockAt(editor, node), node, () => false);
}

/** Selects the break between a block and the block before it, as a native join removes it. */
export function getBlockBreakRange(node: Element) {
  const previous = getAdjacentBlock(node, true);
  if (!previous) {
    return;
  }
  const range = node.ownerDocument.createRange();
  range.setStart(previous, previous.childNodes.length);
  range.setEnd(node, 0);
  return range;
}

/**
 * Finds the blocks on either side of the break a native paragraph split inserted before the caret's
 * block. Exactly one of them is new: depending on the browser and the caret, the split moves either
 * the head or the tail of the original block into a new one.
 *
 * @param records - Mutations of the split, which added the new block.
 */
export function getSplitBlocks(
  editor: HTMLElement,
  caret: Node,
  records: readonly MutationRecord[],
) {
  const second = getClosestWithin(editor, caret, BLOCKS);
  const first = second && getAdjacentBlock(second, true);
  if (!first) {
    return;
  }
  const added = records.flatMap(({ addedNodes }) => [...addedNodes]);
  const isNew = (block: Element) => added.some((node) => node.contains(block));
  return isNew(first) === isNew(second) ? undefined : { first, second };
}

/**
 * Joins the following block into a block, undoing a split. Placeholder breaks that kept either
 * block editable are dropped, as the joined block has the content of both.
 *
 * @returns Whether a following block was joined.
 */
export function joinNextBlock(block: Element) {
  const next = getAdjacentBlock(block, false);
  if (!next) {
    return false;
  }
  while (block.nextSibling && block.nextSibling !== next) {
    block.nextSibling.remove();
  }
  deletePlaceholderBreak(block);
  deletePlaceholderBreak(next);
  block.append(...next.childNodes);
  next.remove();
  return true;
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
    if (!isElement(node) || !node.matches(BLOCKS)) {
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
 * @param onJoin - Creates an optional marker at each removed block boundary, or returns nothing
 *   when the boundary needs none.
 * @returns The number of joined blocks.
 */
export function joinBlocks(
  editor: HTMLElement,
  range: Range,
  onJoin?: (first: Element, block: Element, separator: string) => Node | undefined,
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
      const marker = onJoin(first, block, separator);
      if (marker) {
        first.append(marker);
      }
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
