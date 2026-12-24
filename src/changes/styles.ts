import { createChangeId, getMarkerSelector } from "@/changes/markers";
import {
  HIDE_CHANGES_ATTRIBUTE,
  USER_STYLE_ATTRIBUTE,
  createMarkerStyles,
  getDefaultUserStyleIndex,
  SHOW_BLOCK_MARKERS_ATTRIBUTE,
} from "@/changes/markerStyles";
import { isDifferentialColorsEnabled } from "@/configuration";
import { ATOMIC_CONTENT, isBlankText, TABLE_GRID } from "@/dom/elements";
import { restoreAttributeOnAbort } from "@/dom/mutations";
import type { ResolvedEditorConfig } from "~/types/InlineChangeEditor";

/**
 * Selects the outermost fully deleted containers, including their generated content. CSS
 * `:only-child` ignores live text siblings. Use paths relative to this host instead of putting view
 * state in the editable HTML.
 */
function getDeletedContainerPaths(editor: HTMLElement, deletion: string, host: string) {
  const markers = editor.querySelectorAll(deletion).values();
  let marker = markers.next().value;
  const paths: string[] = [];

  /** Checks descendants before their parent, keeping the grid unless the whole table goes. */
  function collect(element: Element, path: string): boolean {
    const start = paths.length;
    let isDeleted = element !== editor;
    let index = 0;
    for (
      let child = element.firstChild;
      child && (isDeleted || marker);
      child = child.nextSibling
    ) {
      if (!(child instanceof Element)) {
        if (child instanceof Text && !isBlankText(child)) {
          isDeleted = false;
        }
        continue;
      }
      index++;
      // Both walks are in document order, so only the next marker needs checking.
      const candidate = marker && child.contains(marker);
      if (!candidate && !isDeleted) {
        continue;
      }
      if (child === marker || child.matches(ATOMIC_CONTENT)) {
        // A widget stays live. Neither it nor a deletion needs its descendants inspected.
        isDeleted &&= child === marker;
        while (marker && child.contains(marker)) {
          marker = markers.next().value;
        }
        continue;
      }
      // An empty cell or column is structure, not surviving content.
      if (
        (!candidate && !child.matches(TABLE_GRID))
        || !collect(child, `${path} > :nth-child(${index})`)
      ) {
        isDeleted = false;
      }
    }
    if (isDeleted && !element.matches(TABLE_GRID)) {
      paths.length = start;
      paths.push(path);
    }
    return isDeleted;
  }

  collect(editor, host);
  return paths.join(", ");
}

/**
 * Adopts marker styles into the editor's shadow root, or its document otherwise, until `signal`
 * aborts. Returns the switch for showing and hiding changes.
 */
export function adoptMarkerStyles(
  editor: HTMLElement,
  config: ResolvedEditorConfig,
  signal: AbortSignal,
) {
  restoreAttributeOnAbort(editor, HIDE_CHANGES_ATTRIBUTE, signal);
  restoreAttributeOnAbort(editor, SHOW_BLOCK_MARKERS_ATTRIBUTE, signal);
  const root = editor.getRootNode();
  const scope = root instanceof ShadowRoot ? root : editor.ownerDocument;
  // A constructed sheet can only be adopted within the document whose window created it.
  const view = editor.ownerDocument.defaultView;
  if (!view) {
    return {
      reflectShowChanges: (shouldShow: boolean) =>
        editor.toggleAttribute(HIDE_CHANGES_ATTRIBUTE, !shouldShow),
      reflectDifferentialColors: () => {},
    };
  }

  const deletion = getMarkerSelector(config.markers, "del");
  const insertion = getMarkerSelector(config.markers, "ins");
  const markerSelector = `${insertion}, ${deletion}`;
  const createStylesText = () =>
    createMarkerStyles(insertion, deletion, config.styles, isDifferentialColorsEnabled(config));
  const applyUserStyles = (records?: MutationRecord[]) => {
    const markers = new Set<HTMLElement>();
    const addMarker = (element: Element) => {
      if (element instanceof HTMLElement && element.matches(markerSelector)) {
        markers.add(element);
      }
      element
        .querySelectorAll<HTMLElement>(markerSelector)
        .forEach((marker) => markers.add(marker));
    };

    if (records) {
      records.forEach((record) => {
        if (record.type === "attributes" && record.target instanceof HTMLElement) {
          addMarker(record.target);
        } else if (record.type === "childList") {
          record.addedNodes.forEach((node) => {
            if (node instanceof Element) {
              addMarker(node);
            }
          });
        }
      });
    } else {
      editor.querySelectorAll<HTMLElement>(markerSelector).forEach((marker) => markers.add(marker));
    }

    markers.forEach((marker) => {
      const userId = marker.dataset.userId;
      if (userId) {
        marker.setAttribute(USER_STYLE_ATTRIBUTE, String(getDefaultUserStyleIndex(userId)));
      }
    });
  };
  applyUserStyles();
  const sheet = new view.CSSStyleSheet();
  let stylesText = createStylesText();
  sheet.replaceSync(stylesText);
  scope.adoptedStyleSheets = [...scope.adoptedStyleSheets, sheet];

  const id = createChangeId();
  const host = `[${HIDE_CHANGES_ATTRIBUTE}="${id}"]`;
  // A sibling can move into a hidden path before the mutation observer runs.
  const hasDeletion = view.CSS.supports("selector(:has(*))") ? `:where(:has(${deletion}))` : "";
  let containers = "";
  const replaceStyles = () => {
    const rule = containers ? `:where(${containers})${hasDeletion} { display: none; }` : "";
    sheet.replaceSync(stylesText + rule);
  };
  /** Only replace the stylesheet when the set of hidden paths changes. */
  const refresh = (records?: MutationRecord[]) => {
    applyUserStyles(records);
    const next = getDeletedContainerPaths(editor, deletion, host);
    if (next !== containers) {
      containers = next;
      replaceStyles();
    }
  };
  const observer = new MutationObserver(refresh);
  // Update before change listeners read the view; the observer also covers external edits.
  editor.addEventListener(
    "ice-change",
    () => {
      const records = observer.takeRecords();
      if (records.length) {
        refresh(records);
      }
    },
    { signal },
  );
  signal.addEventListener("abort", () => {
    observer.disconnect();
    scope.adoptedStyleSheets = scope.adoptedStyleSheets.filter((adopted) => adopted !== sheet);
  });

  return {
    reflectShowChanges(shouldShow: boolean) {
      if (shouldShow) {
        observer.disconnect();
        editor.removeAttribute(HIDE_CHANGES_ATTRIBUTE);
        return;
      }
      editor.setAttribute(HIDE_CHANGES_ATTRIBUTE, id);
      refresh();
      observer.observe(editor, {
        subtree: true,
        childList: true,
        characterData: true,
        attributeFilter: ["class", "data-change-id", "data-user-id", "contenteditable"],
      });
    },
    reflectDifferentialColors() {
      stylesText = createStylesText();
      replaceStyles();
    },
  };
}
