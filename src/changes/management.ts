import { joinNextBlock } from "@/changes/blocks";
import {
  getMarkerLastUpdatedAt,
  getMarkerSelector,
  getMarkerType,
  getTrailingBlockBreak,
} from "@/changes/markers";
import { isCleanupEmptyShellsEnabled } from "@/configuration";
import { BLOCKS, getClosestWithin } from "@/dom/elements";
import { createPurifierCache } from "@/dom/sanitize";
import type { ChangeManagementContext, ChangeResolutionContext } from "~/types/changes";
import type { DocumentWindow } from "~/types/dom";
import type { EditorChange, MarkerConfig } from "~/types/InlineChangeEditor";

/**
 * Uses a dedicated DOMPurify instance separate from paste sanitization. `SANITIZE_DOM` is disabled
 * so legitimate block IDs matching DOM properties (such as `id="target"` or `id="title"`) are
 * preserved while keeping event-handler, URI, and attribute-name checks active.
 */
const getBlockAttributePurifier = createPurifierCache({ SANITIZE_DOM: false });

/** Structural shells that may otherwise remain after their final live content is deleted. */
const EMPTY_SHELLS = `figure, picture, figcaption, details, summary, dl, dt, dd, address, ul, ol, menu, li, blockquote, pre, article, aside, main, nav, section, header, footer`;

/** Whether an element has live text or media outside a pending deletion marker. */
function hasLiveContent(element: HTMLElement, deletion: string) {
  if (element.querySelector(deletion)) {
    return true;
  }
  const text = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT, (node) =>
    node.parentElement?.closest(deletion)
      ? NodeFilter.FILTER_SKIP
      : node.nodeValue?.trim()
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_SKIP,
  );
  if (text.nextNode()) {
    return true;
  }
  return Boolean(
    [
      ...element.querySelectorAll<HTMLElement>(
        'img, video, audio, canvas, hr, svg, math, iframe, object, embed, [contenteditable="false" i]',
      ),
    ].some((content) => !content.closest(deletion)),
  );
}

/** Removes structural shells left empty after a change is resolved. */
function deleteEmptyShells({ editor, config }: ChangeResolutionContext, shells: HTMLElement[]) {
  const deletion = getMarkerSelector(config.markers, "del");
  let hasChanged = false;
  shells.forEach((shell) => {
    if (editor.contains(shell) && !hasLiveContent(shell, deletion)) {
      shell.remove();
      hasChanged = true;
    }
  });
  return hasChanged;
}

/** Finds recognized change markers, optionally limiting them to one change ID. */
function getChangeMarkers({ editor, config }: ChangeManagementContext, id?: string) {
  return [...editor.querySelectorAll<HTMLElement>("[data-change-id]")].filter(
    (marker) =>
      (id === undefined || marker.dataset.changeId === id) && getMarkerType(marker, config.markers),
  );
}

/** Returns the nesting depth of an element for inner-first shell cleanup. */
function getElementDepth(element: HTMLElement) {
  let result = 0;
  for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
    result++;
  }
  return result;
}

/** Validates the stored name/value pairs for a joined block's original attributes. */
function isAttributePair(value: unknown): value is [string, string] {
  return (
    Array.isArray(value)
    && value.length === 2
    && typeof value[0] === "string"
    && typeof value[1] === "string"
  );
}

/** Groups markers into changes in document order, combining markers that share a change ID. */
function groupChanges(markers: HTMLElement[], config: MarkerConfig): EditorChange[] {
  const changes = new Map<string, EditorChange>();
  markers.forEach((marker) => {
    const id = marker.dataset.changeId;
    const changeType = getMarkerType(marker, config);
    if (!id || !changeType) {
      return;
    }
    const text = marker.textContent ?? "";
    const lastUpdatedAt = getMarkerLastUpdatedAt(marker);
    const existing = changes.get(id);
    if (existing) {
      existing.text += text;
      // The editor writes UTC ISO timestamps, which sort as strings.
      if (lastUpdatedAt > existing.lastUpdatedAt) {
        existing.lastUpdatedAt = lastUpdatedAt;
      }
      return;
    }
    changes.set(id, {
      id,
      type: changeType,
      user: {
        id: marker.dataset.userId ?? "",
        name: marker.dataset.userName ?? "",
      },
      timestamp: marker.dataset.timestamp ?? "",
      lastUpdatedAt,
      text,
    });
  });
  return [...changes.values()];
}

/** Lists marker changes, combining markers that belong to the same change ID. */
export function getChanges(context: ChangeManagementContext): EditorChange[] {
  return groupChanges(getChangeMarkers(context), context.config.markers);
}

/**
 * Lists the changes with a marker intersecting a range, each including its markers elsewhere. A
 * collapsed range finds the changes around the caret.
 */
export function getChangesInRange(context: ChangeManagementContext, range: Range): EditorChange[] {
  const markers = getChangeMarkers(context);
  const ids = new Set(
    markers.filter((marker) => range.intersectsNode(marker)).map(({ dataset }) => dataset.changeId),
  );
  return groupChanges(
    markers.filter(({ dataset }) => ids.has(dataset.changeId)),
    context.config.markers,
  );
}

/** Selects each marker of a change, in document order. */
export function getChangeRanges(context: ChangeManagementContext, id: string): Range[] {
  return getChangeMarkers(context, id).map((marker) => {
    const range = marker.ownerDocument.createRange();
    range.selectNode(marker);
    return range;
  });
}

/** Restores the block removed by a tracked join when rejecting its boundary marker. */
function restoreJoinedBlock(marker: HTMLElement, view: DocumentWindow | null) {
  const tag = marker.dataset.iceBlockTag;
  if (!tag) {
    return false;
  }
  if (!BLOCKS.split(", ").includes(tag)) {
    throw new Error(`Unknown block tag on deletion marker: ${tag}`);
  }

  const encodedAttributes = marker.dataset.iceBlockAttributes;
  if (!encodedAttributes) {
    throw new Error("Missing original block attributes on deletion marker");
  }
  const attributes: unknown = JSON.parse(encodedAttributes);
  if (!Array.isArray(attributes) || !attributes.every(isAttributePair)) {
    throw new Error("Invalid original block attributes on deletion marker");
  }

  const parent = marker.parentElement;
  const container = parent?.parentNode;
  if (!parent || !container) {
    return false;
  }
  const block = parent.ownerDocument.createElement(tag);
  if (attributes.length) {
    if (!view) {
      throw new Error("Cannot sanitize restored block attributes without a document window");
    }
    const purifier = getBlockAttributePurifier(view);
    attributes.forEach(([name, value]) => {
      if (purifier.isValidAttribute(tag, name, value)) {
        block.setAttribute(name, value);
      }
    });
  }

  for (let node = marker.nextSibling; node;) {
    const next = node.nextSibling;
    block.append(node);
    node = next;
  }
  marker.remove();

  const reference = parent.nextSibling;
  const separator = marker.dataset.iceBlockSeparator ?? "";
  if (separator) {
    container.insertBefore(parent.ownerDocument.createTextNode(separator), reference);
  }
  container.insertBefore(block, reference);
  return true;
}

/**
 * Rejects a block-break insertion, joining the blocks it split. A break that was since joined by a
 * deletion leaves content after its marker, and only the marker is removed.
 */
function rejectBlockBreak({ editor, config }: ChangeResolutionContext, marker: HTMLElement) {
  if (!marker.dataset.iceBlockTag) {
    return false;
  }
  const block = getClosestWithin(editor, marker, BLOCKS);
  const isLive = block && getTrailingBlockBreak(config.markers, block) === marker;
  marker.remove();
  if (isLive) {
    joinNextBlock(block);
  }
  return true;
}

/** Resolves markers in reverse document order so nested and split blocks remain valid. */
function resolveMarkers(
  context: ChangeResolutionContext,
  markers: HTMLElement[],
  shouldAccept: boolean,
  view: DocumentWindow | null = context.editor.ownerDocument.defaultView,
) {
  const { editor, config } = context;
  let hasChanged = false;
  const shells = new Set<HTMLElement>();
  markers.toReversed().forEach((marker) => {
    const changeType = getMarkerType(marker, config.markers);
    if (!changeType) {
      return;
    }
    if (!shouldAccept && changeType === "ins" && rejectBlockBreak(context, marker)) {
      hasChanged = true;
      return;
    }
    const shouldDelete =
      (changeType === "ins" && !shouldAccept) || (changeType === "del" && shouldAccept);
    if (shouldDelete) {
      for (
        let ancestor = marker.parentElement;
        ancestor && ancestor !== editor;
        ancestor = ancestor.parentElement
      ) {
        if (ancestor.matches(EMPTY_SHELLS)) {
          shells.add(ancestor);
        }
      }
      marker.remove();
    } else {
      if (!shouldAccept && changeType === "del" && restoreJoinedBlock(marker, view)) {
        hasChanged = true;
        return;
      }
      marker.replaceWith(...marker.childNodes);
    }
    hasChanged = true;
  });
  const orderedShells = [...shells].toSorted(
    (left, right) => getElementDepth(right) - getElementDepth(left),
  );
  return (
    (isCleanupEmptyShellsEnabled(config) && deleteEmptyShells(context, orderedShells)) || hasChanged
  );
}

/** Applies an accept or reject operation to every marker in one change ID. */
export function resolveChange(context: ChangeResolutionContext, id: string, shouldAccept: boolean) {
  return resolveMarkers(context, getChangeMarkers(context, id), shouldAccept);
}

/** Applies an accept or reject operation to all tracked markers. */
export function resolveAllChanges(
  context: ChangeResolutionContext,
  shouldAccept: boolean,
  view: DocumentWindow | null = context.editor.ownerDocument.defaultView,
) {
  return resolveMarkers(context, getChangeMarkers(context), shouldAccept, view);
}

/** Serializes the content as if every change were accepted or rejected, without changing the editor. */
export function getResolvedContent(
  { editor, config }: ChangeResolutionContext,
  shouldAccept: boolean,
) {
  // An inert document neither loads the copy's media nor upgrades its custom elements.
  const inertDocument = editor.ownerDocument.implementation.createHTMLDocument();
  const copy = inertDocument.importNode(editor, true);
  resolveAllChanges({ editor: copy, config }, shouldAccept, editor.ownerDocument.defaultView);
  return copy.innerHTML;
}
