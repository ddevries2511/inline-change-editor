import { isAtBlockEnd } from "@/changes/blocks";
import { applyMarkerStyleAttributes } from "@/changes/markerStyles";
import { isAllowEditingOtherUsersChangesEnabled } from "@/configuration";
import { getClosestWithin, hasContent, isHTMLElement, isTextNode } from "@/dom/elements";
import type { MarkerContext } from "~/types/changes";
import type {
  ChangeType,
  MarkerConfig,
  MarkerDescriptionContext,
} from "~/types/InlineChangeEditor";

/** Splits configured class names, which may be empty to identify markers by tag alone. */
function getMarkerClasses(config: MarkerConfig, changeType: ChangeType) {
  return config.classes[changeType].split(/\s+/).filter(Boolean);
}

/** Distinguishes tracked changes from ordinary elements, even when both types share a tag. */
export function getMarkerSelector(config: MarkerConfig, changeType: ChangeType) {
  const classes = getMarkerClasses(config, changeType).map((name) => `.${CSS.escape(name)}`);
  return `${CSS.escape(config.tags[changeType])}${classes.join("")}[data-change-id]`;
}

/** Selects the markers of inserted or deleted block breaks. */
export function getBlockBreakSelector(config: MarkerConfig, changeType: ChangeType) {
  return `${getMarkerSelector(config, changeType)}[data-ice-block-tag]`;
}

/**
 * Finds the insertion of the break after a block. Its marker ends the block until the break is
 * joined, which leaves the joined content after it.
 */
export function getTrailingBlockBreak(config: MarkerConfig, block: Element) {
  const selector = getBlockBreakSelector(config, "ins");
  const marker = [...block.querySelectorAll<HTMLElement>(selector)].at(-1);
  return marker && isAtBlockEnd(block, marker) ? marker : undefined;
}

/** Finds the nearest enclosing marker of the requested type within the editor. */
export function getMarkerAt({ editor, config }: MarkerContext, node: Node, changeType: ChangeType) {
  return getClosestWithin(editor, node, getMarkerSelector(config.markers, changeType));
}

/** Finds the configured marker type of an element. */
export function getMarkerType(element: HTMLElement, config: MarkerConfig): ChangeType | undefined {
  if (element.matches(getMarkerSelector(config, "ins"))) {
    return "ins";
  }
  if (element.matches(getMarkerSelector(config, "del"))) {
    return "del";
  }
}

/** Whether the current user may edit every insertion intersected by a range. */
export function canEditRange({ editor, config }: MarkerContext, range: Range) {
  if (isAllowEditingOtherUsersChangesEnabled(config)) {
    return true;
  }

  const selector = getMarkerSelector(config.markers, "ins");
  if (range.collapsed) {
    const insertion = getClosestWithin(editor, range.startContainer, selector);
    return !insertion || insertion.dataset.userId === config.user.id;
  }

  return [...editor.querySelectorAll<HTMLElement>(selector)].every(
    (insertion) => insertion.dataset.userId === config.user.id || !range.intersectsNode(insertion),
  );
}

/** Returns a neighboring marker only if its type and author allow merging. */
export function getMergeCandidate(
  { config }: MarkerContext,
  node: ChildNode | null,
  changeType: ChangeType,
) {
  return isHTMLElement(node)
    && node.matches(getMarkerSelector(config.markers, changeType))
    && !node.hasAttribute("data-ice-block-tag")
    && node.dataset.userId === config.user.id
    ? node
    : null;
}

/** Creates a configured marker without assigning an identity until merging is complete. */
export function createMarker({ editor, config }: MarkerContext, changeType: ChangeType) {
  const marker = editor.ownerDocument.createElement(config.markers.tags[changeType]);
  const classes = getMarkerClasses(config.markers, changeType);
  // Chromium and Firefox add an empty class attribute for `classList.add()` without names.
  if (classes.length) {
    marker.classList.add(...classes);
  }
  applyMarkerStyleAttributes(marker, changeType, config.user.id);
  return marker;
}

/**
 * Checks before any edit that both marker types can be created and recognized apart. Invalid tag
 * names make the browser throw a `DOMException` while creating or matching them.
 *
 * @throws Error if a marker of one type would also match the other type.
 */
export function assertDistinctMarkers(context: MarkerContext) {
  (
    [
      ["ins", "del"],
      ["del", "ins"],
    ] as const
  ).forEach(([changeType, otherType]) => {
    const marker = createMarker(context, changeType);
    marker.dataset.changeId = "";
    if (marker.matches(getMarkerSelector(context.config.markers, otherType))) {
      throw new Error("Insertion and deletion markers must differ in tag or class");
    }
  });
}

/**
 * Creates a random version 4 UUID. `crypto.randomUUID()` only exists in secure contexts, so
 * plain-HTTP pages fall back to `crypto.getRandomValues()`, which is always available.
 */
export function createChangeId() {
  if (typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Provides a marker label with the content and its last-update attribution. */
export function createDefaultMarkerDescription({
  type: changeType,
  author,
  lastUpdatedAt,
  blockTag,
}: MarkerDescriptionContext) {
  const changeKind = changeType === "ins" ? "Insertion" : "Deletion";
  const content = blockTag ? "block break" : "content";
  const name = author || "Unknown author";
  const updatedAt = lastUpdatedAt
    ? new Date(lastUpdatedAt).toLocaleString()
    : "unknown date and time";
  return `${changeKind}: ${content}\nAuthor: ${name}\nLast updated ${updatedAt}.`;
}

/** Reads a marker's last-edit timestamp, falling back to its creation time for legacy markup. */
export function getMarkerLastUpdatedAt(marker: HTMLElement) {
  return marker.dataset.lastChangeTimestamp ?? marker.dataset.timestamp ?? "";
}

/** Creates a marker description without changing its authorship or timestamps. */
export function getMarkerDescription(context: MarkerContext, marker: HTMLElement) {
  const changeType = getMarkerType(marker, context.config.markers);
  if (!changeType) {
    throw new Error("Cannot describe an unrecognized change marker");
  }

  const description = context.config.formatMarkerDescription({
    type: changeType,
    author: marker.dataset.userName ?? "",
    lastUpdatedAt: getMarkerLastUpdatedAt(marker),
    text: marker.textContent ?? "",
    ...(marker.dataset.iceBlockTag ? { blockTag: marker.dataset.iceBlockTag } : {}),
  });
  if (!description.trim()) {
    throw new Error("Marker descriptions must not be empty");
  }
  return description;
}

/** Applies a marker description without changing its authorship or timestamps. */
export function updateMarkerDescription(context: MarkerContext, marker: HTMLElement) {
  const description = getMarkerDescription(context, marker);
  marker.title = description;
  marker.setAttribute("aria-label", description);
}

/**
 * Assigns identity and authorship once. Existing changes retain their creation timestamp.
 *
 * @param changeId - Shared ID for new markers belonging to a multi-part deletion.
 */
export function updateMarkerMetadata(
  context: MarkerContext,
  marker: HTMLElement,
  changeId?: string,
) {
  const now = new Date().toISOString();
  if (!marker.hasAttribute("data-change-id")) {
    marker.dataset.changeId = changeId ?? createChangeId();
    marker.dataset.userId = context.config.user.id;
    marker.dataset.userName = context.config.user.name;
    marker.dataset.timestamp = now;
  }
  marker.dataset.lastChangeTimestamp = now;
  updateMarkerDescription(context, marker);
}

/** Removes empty text nodes left by splitting text at either edge of a marker. */
function deleteEmptyTextSiblings(marker: HTMLElement) {
  for (const node of [marker.previousSibling, marker.nextSibling]) {
    if (isTextNode(node) && !node.length) {
      node.remove();
    }
  }
}

/**
 * Joins compatible neighbors in document order, preferring the left marker when both match.
 *
 * @returns The surviving neighbor, or the new marker if neither neighbor matches.
 */
function mergeAdjacentMarkers(context: MarkerContext, marker: HTMLElement, changeType: ChangeType) {
  const left = getMergeCandidate(context, marker.previousSibling, changeType);
  const right = getMergeCandidate(context, marker.nextSibling, changeType);
  if (left) {
    left.append(...marker.childNodes);
    marker.remove();
    if (right) {
      left.append(...right.childNodes);
      right.remove();
    }
    return left;
  }
  if (right) {
    right.prepend(...marker.childNodes);
    marker.remove();
    return right;
  }
  return marker;
}

/** Records a newly placed marker against the change that survives merging. */
export function finalizeMarker(
  context: MarkerContext,
  marker: HTMLElement,
  changeType: ChangeType,
  changeId?: string,
) {
  deleteEmptyTextSiblings(marker);
  const change = mergeAdjacentMarkers(context, marker, changeType);
  updateMarkerMetadata(context, change, changeId);
  return change;
}

/**
 * Moves the content after the caret into a shallow clone retaining the marker's metadata. Extends
 * the caller's range rather than creating another, which would slow down later edits.
 */
function extractMarkerTail(range: Range, marker: HTMLElement) {
  range.setEnd(marker, marker.childNodes.length);
  const right = marker.cloneNode(false);
  right.appendChild(range.extractContents());
  return right;
}

/**
 * Splits a marker at a collapsed range and collapses the range between the halves.
 *
 * @returns The right half, detached if it contained no text or atomic content.
 */
export function splitMarker(context: MarkerContext, range: Range, marker: HTMLElement) {
  const right = extractMarkerTail(range, marker);
  marker.after(right);
  range.setStartAfter(marker);
  range.collapse(true);
  if (!hasContent(marker)) {
    marker.remove();
  } else {
    updateMarkerDescription(context, marker);
  }
  if (isHTMLElement(right)) {
    if (!hasContent(right)) {
      right.remove();
    } else {
      updateMarkerDescription(context, right);
    }
  }
  return right;
}
