import type { ChangeType } from "~/types/InlineChangeEditor";

/** Hides the changes inside the element that has it, such as an editing host. */
export const HIDE_CHANGES_ATTRIBUTE = "data-ice-hide-changes";
/** Enables visible block marks for empty block-break insertions and deletions. */
export const SHOW_BLOCK_MARKERS_ATTRIBUTE = "data-ice-show-block-markers";
/** Gives every author the shared marker colors instead of their palette color. */
export const SHARED_COLORS_ATTRIBUTE = "data-ice-shared-colors";

/** Change type of a marker, so stylesheets can select markers of any configured tag and class. */
export const CHANGE_TYPE_ATTRIBUTE = "data-ice-change-type";
/** Index assigned to a marker so it can receive its author's palette color. */
export const USER_STYLE_ATTRIBUTE = "data-ice-user-style";

/** Number of author colors in the palette of the default stylesheet. */
export const USER_PALETTE_SIZE = 10;

/**
 * Returns a stable palette index for an author ID.
 *
 * @param userId - Stable author identifier.
 * @returns A palette index from zero up to {@link USER_PALETTE_SIZE}.
 */
export function getDefaultUserStyleIndex(userId: string) {
  let hash = 0;
  for (const character of userId) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }
  return hash % USER_PALETTE_SIZE;
}

/** Sets an attribute unless it already has the value, so unchanged markers cause no mutations. */
function setChangedAttribute(element: Element, name: string, value: string) {
  if (element.getAttribute(name) !== value) {
    element.setAttribute(name, value);
  }
}

/**
 * Gives a marker the attributes that stylesheets select it by: its change type and, with an author,
 * the author's palette index.
 *
 * @param marker - Insertion or deletion marker.
 * @param changeType - Configured type of the marker.
 * @param userId - Author of the marker; defaults to its `data-user-id`.
 */
export function applyMarkerStyleAttributes(
  marker: Element,
  changeType: ChangeType,
  userId = marker.getAttribute("data-user-id"),
) {
  setChangedAttribute(marker, CHANGE_TYPE_ATTRIBUTE, changeType);
  if (userId) {
    setChangedAttribute(marker, USER_STYLE_ATTRIBUTE, String(getDefaultUserStyleIndex(userId)));
  }
}

/**
 * Creates the rules that tracked changes need whatever their appearance: insertions keep typed
 * spaces, and deletions are hidden inside an element with {@link HIDE_CHANGES_ATTRIBUTE}. They have
 * zero specificity, like the default stylesheet.
 *
 * @param insertion - CSS selector for insertion markers.
 * @param deletion - CSS selector for deletion markers.
 * @returns CSS rules that can be adopted in a document or shadow root.
 */
export function createBehaviorStyles(insertion: string, deletion: string) {
  return `
    :where(${insertion}) {
      white-space: pre-wrap;
    }
    :where([${HIDE_CHANGES_ATTRIBUTE}]) :where(${deletion}) {
      display: none;
    }
  `;
}
