import type { EditorUserStyles, MarkerStyle, UserMarkerStyles } from "~/types/InlineChangeEditor";

/** Default translucent background applied to insertion markers. */
export const INSERTION_BACKGROUND = "rgba(46, 160, 67, 0.2)";
/** Default translucent background applied to deletion markers. */
export const DELETION_BACKGROUND = "rgba(248, 81, 73, 0.2)";
/** Default CSS filter applied to media inside insertion markers. */
export const INSERTION_FILTER = "sepia(1) saturate(1.5) hue-rotate(70deg)";
/** Default CSS filter applied to media inside deletion markers. */
export const DELETION_FILTER = "sepia(1) saturate(1.5) hue-rotate(310deg)";

/** Hides the changes inside the element that has it, such as an editing host. */
export const HIDE_CHANGES_ATTRIBUTE = "data-ice-hide-changes";
/** Enables visible block marks for empty block-boundary deletions. */
export const SHOW_BLOCK_MARKERS_ATTRIBUTE = "data-ice-show-block-markers";

/** Index assigned to a marker so it can receive its author's default palette style. */
export const USER_STYLE_ATTRIBUTE = "data-ice-user-style";

/** Default user palette, designed to remain distinct for at least ten authors. */
export const DEFAULT_USER_PALETTE: readonly EditorUserStyles[string][] = [
  {
    ins: { backgroundColor: "rgba(37, 99, 235, 0.16)" },
    del: { backgroundColor: "rgba(37, 99, 235, 0.38)" },
  },
  {
    ins: { backgroundColor: "rgba(124, 58, 237, 0.16)" },
    del: { backgroundColor: "rgba(124, 58, 237, 0.38)" },
  },
  {
    ins: { backgroundColor: "rgba(8, 145, 178, 0.16)" },
    del: { backgroundColor: "rgba(8, 145, 178, 0.38)" },
  },
  {
    ins: { backgroundColor: "rgba(194, 65, 12, 0.16)" },
    del: { backgroundColor: "rgba(194, 65, 12, 0.38)" },
  },
  {
    ins: { backgroundColor: "rgba(192, 38, 211, 0.16)" },
    del: { backgroundColor: "rgba(192, 38, 211, 0.38)" },
  },
  {
    ins: { backgroundColor: "rgba(79, 70, 229, 0.16)" },
    del: { backgroundColor: "rgba(79, 70, 229, 0.38)" },
  },
  {
    ins: {
      backgroundColor: "rgba(46, 160, 67, 0.2)",
      mediaFilter: "sepia(1) saturate(1.5) hue-rotate(70deg)",
    },
    del: {
      backgroundColor: "rgba(248, 81, 73, 0.2)",
      mediaFilter: "sepia(1) saturate(1.5) hue-rotate(310deg)",
    },
  },
  {
    ins: { backgroundColor: "rgba(161, 98, 7, 0.16)" },
    del: { backgroundColor: "rgba(161, 98, 7, 0.38)" },
  },
  {
    ins: { backgroundColor: "rgba(71, 85, 105, 0.16)" },
    del: { backgroundColor: "rgba(71, 85, 105, 0.38)" },
  },
  {
    ins: { backgroundColor: "rgba(190, 24, 93, 0.16)" },
    del: { backgroundColor: "rgba(190, 24, 93, 0.38)" },
  },
] as const;

/**
 * Returns a stable palette index for an author ID.
 *
 * @param userId - Stable author identifier.
 * @returns A palette index from zero through nine.
 */
export function getDefaultUserStyleIndex(userId: string) {
  let hash = 0;
  for (const character of userId) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }
  return hash % DEFAULT_USER_PALETTE.length;
}

function resolveMarkerStyle(style: MarkerStyle | string | undefined) {
  if (!style) {
    return undefined;
  }
  return typeof style === "string" ? { backgroundColor: style } : style;
}

function getChangeStyle(author: UserMarkerStyles | undefined, changeType: "ins" | "del") {
  return resolveMarkerStyle(author?.[changeType]);
}

function cssAttributeValue(value: string) {
  return JSON.stringify(value);
}

/**
 * Styles markers at zero specificity so author rules can override them. Deletions keep their
 * original whitespace handling and take precedence over nested insertions. Inside an element with
 * {@link HIDE_CHANGES_ATTRIBUTE}, the text reads as if the changes were accepted: deletions are
 * hidden, and insertions keep only the spacing of the text they add.
 *
 * @param insertion - CSS selector for insertion markers.
 * @param deletion - CSS selector for deletion markers.
 * @returns CSS rules that can be adopted in a document or shadow root.
 */
export function createMarkerStyles(
  insertion: string,
  deletion: string,
  styles: EditorUserStyles = {},
  differentialColors = true,
) {
  const hidden = `:where([${HIDE_CHANGES_ATTRIBUTE}])`;
  let userRules = "";
  let deletionRules = "";
  if (differentialColors) {
    DEFAULT_USER_PALETTE.forEach((palette, index) => {
      const insertionStyle = resolveMarkerStyle(palette.ins);
      const deletionStyle = resolveMarkerStyle(palette.del);
      if (insertionStyle?.backgroundColor) {
        userRules += `
    :where(${insertion}[${USER_STYLE_ATTRIBUTE}="${index}"]) {
      background-color: ${insertionStyle.backgroundColor};
    }`;
      }
      if (deletionStyle?.backgroundColor) {
        userRules += `
    :where(${deletion}[${USER_STYLE_ATTRIBUTE}="${index}"]) {
      background-color: ${deletionStyle.backgroundColor};
    }`;
        deletionRules += `
    :where(${deletion}[${USER_STYLE_ATTRIBUTE}="${index}"]),
    :where(${deletion}[${USER_STYLE_ATTRIBUTE}="${index}"]) :where(${insertion}) {
      background-color: ${deletionStyle.backgroundColor};
    }`;
      }
    });
  }
  Object.entries(styles).forEach(([userId, authorStyle]) => {
    const insertionStyle = getChangeStyle(authorStyle, "ins");
    const deletionStyle = getChangeStyle(authorStyle, "del");
    const user = cssAttributeValue(userId);
    if (insertionStyle?.backgroundColor) {
      userRules += `
    :where(${insertion}[data-user-id=${user}]) {
      background-color: ${insertionStyle.backgroundColor};
    }`;
    }
    if (deletionStyle?.backgroundColor) {
      userRules += `
    :where(${deletion}[data-user-id=${user}]) {
      background-color: ${deletionStyle.backgroundColor};
    }`;
      deletionRules += `
    :where(${deletion}[data-user-id=${user}]),
    :where(${deletion}[data-user-id=${user}]) :where(${insertion}) {
      background-color: ${deletionStyle.backgroundColor};
    }`;
    }
    if (insertionStyle?.mediaFilter) {
      userRules += `
    :where(${insertion}[data-user-id=${user}] :where(img, video, audio)) {
      filter: ${insertionStyle.mediaFilter};
    }`;
    }
    if (deletionStyle?.mediaFilter) {
      userRules += `
    :where(${deletion}[data-user-id=${user}] :where(img, video, audio)) {
      filter: ${deletionStyle.mediaFilter};
    }`;
    }
  });
  return `
    :where(${insertion}) {
      background-color: ${INSERTION_BACKGROUND};
      white-space: pre-wrap;
    }
    :where(${deletion}),
    :where(${deletion}) :where(${insertion}) {
      background-color: ${DELETION_BACKGROUND};
    }
    :where([${SHOW_BLOCK_MARKERS_ATTRIBUTE}]) :where(${deletion}[data-ice-block-tag]:empty)::before {
      content: "¶";
    }
    :where(${insertion}) :where(img, video, audio) {
      filter: ${INSERTION_FILTER};
    }
    :where(${deletion}) :where(img, video, audio) {
      filter: ${DELETION_FILTER};
    }
    ${userRules}
    ${deletionRules}
    ${hidden} :where(${deletion}) {
      display: none;
    }
    ${hidden} :where(${insertion}) {
      background-color: transparent;
      text-decoration: none;
    }
    ${hidden} :where(${insertion}) :where(img, video, audio) {
      filter: none;
    }
  `;
}

/**
 * Creates styles for saved HTML using the default insertion and deletion marker configuration.
 *
 * @returns CSS rules matching `ins.ice-insert[data-change-id]` and
 *   `del.ice-delete[data-change-id]`.
 */
export function createDefaultMarkerStyles(
  styles: EditorUserStyles = {},
  differentialColors = true,
) {
  return createMarkerStyles(
    "ins.ice-insert[data-change-id]",
    "del.ice-delete[data-change-id]",
    styles,
    differentialColors,
  );
}
