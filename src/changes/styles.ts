import { createChangeId, getMarkerSelector, getMarkerType } from "@/changes/markers";
import {
  applyMarkerStyleAttributes,
  createBehaviorStyles,
  HIDE_CHANGES_ATTRIBUTE,
  SHARED_COLORS_ATTRIBUTE,
  SHOW_BLOCK_MARKERS_ATTRIBUTE,
} from "@/changes/markerStyles";
import {
  ATOMIC_CONTENT,
  isBlankText,
  isElement,
  isHTMLElement,
  isShadowRoot,
  isTextNode,
  TABLE_GRID,
} from "@/dom/elements";
import { restoreAttributeOnAbort } from "@/dom/mutations";
import type {
  EditorStylesheet,
  MarkerConfig,
  ResolvedEditorConfig,
} from "~/types/InlineChangeEditor";
import defaultStylesheet from "@/changes/markerStyles.css?inline";

/** The parsed default stylesheet of each document, shared by the editors in it. */
const defaultSheets = new WeakMap<Document, CSSStyleSheet>();

/**
 * Returns a sheet that can be adopted in the editor's window, parsing CSS text there. A sheet
 * constructed by another window is returned as is and rejected by the browser when adopted.
 */
function toAdoptableSheet(view: Window & typeof globalThis, stylesheet: EditorStylesheet) {
  if (typeof stylesheet !== "string") {
    return stylesheet;
  }
  const sheet = new view.CSSStyleSheet();
  sheet.replaceSync(stylesheet);
  return sheet;
}

/**
 * Adopts the default sheet before the sheets `scope` already adopted, and the editor's own sheets
 * after them. Some browsers adopt sheets one at a time, so the previous list is restored when the
 * browser rejects one of them.
 */
function adoptSheets(
  scope: DocumentOrShadowRoot,
  defaultSheet: CSSStyleSheet,
  sheets: readonly CSSStyleSheet[],
) {
  const previous = [...scope.adoptedStyleSheets];
  try {
    scope.adoptedStyleSheets = [defaultSheet, ...previous, ...sheets];
  } catch (error) {
    scope.adoptedStyleSheets = previous;
    throw error;
  }
}

/**
 * Returns the default stylesheet for a document, parsing it in the document's window the first
 * time. It is the same stylesheet as `inline-change-editor/style.css`.
 */
function getDefaultSheet(view: Window & typeof globalThis) {
  const cached = defaultSheets.get(view.document);
  if (cached) {
    return cached;
  }
  const sheet = toAdoptableSheet(view, defaultStylesheet);
  defaultSheets.set(view.document, sheet);
  return sheet;
}

/**
 * Removes one adoption of the default sheet and of each of the editor's own sheets, keeping those
 * made by the page or other editors. Sheets can be shared, so the editor's own sheets are looked
 * for from the first one on, which no other editor adopts.
 */
function removeAdoptedSheets(
  scope: DocumentOrShadowRoot,
  defaultSheet: CSSStyleSheet,
  sheets: readonly CSSStyleSheet[],
) {
  const adopted = [...scope.adoptedStyleSheets];
  const remove = (index: number) => {
    if (index !== -1) {
      adopted.splice(index, 1);
    }
  };
  const start = sheets[0] ? adopted.indexOf(sheets[0]) : -1;
  sheets.forEach((sheet) =>
    remove(start === -1 ? adopted.lastIndexOf(sheet) : adopted.indexOf(sheet, start)),
  );
  remove(adopted.indexOf(defaultSheet));
  scope.adoptedStyleSheets = adopted;
}

/**
 * Gives the markers that mutations added or changed the attributes stylesheets select them by. This
 * covers markers the page inserts or edits itself; the editor marks its own markers when it creates
 * or loads them.
 */
function applyStyleAttributes(records: readonly MutationRecord[], config: MarkerConfig) {
  const selector = `${getMarkerSelector(config, "ins")}, ${getMarkerSelector(config, "del")}`;
  const markers = new Set<HTMLElement>();
  const addMarkers = (element: Element) => {
    if (isHTMLElement(element) && element.matches(selector)) {
      markers.add(element);
    }
    element.querySelectorAll<HTMLElement>(selector).forEach((marker) => markers.add(marker));
  };
  records.forEach((record) => {
    if (record.type === "attributes" && isHTMLElement(record.target)) {
      addMarkers(record.target);
    } else if (record.type === "childList") {
      record.addedNodes.forEach((node) => {
        if (isElement(node)) {
          addMarkers(node);
        }
      });
    }
  });
  markers.forEach((marker) => {
    const changeType = getMarkerType(marker, config);
    if (changeType) {
      applyMarkerStyleAttributes(marker, changeType);
    }
  });
}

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
      if (!isElement(child)) {
        if (isTextNode(child) && !isBlankText(child)) {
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
 * Adopts the default stylesheet, the built-in marker rules and then the configured stylesheets into
 * the editor's shadow root, or its document otherwise, until `signal` aborts. Returns the switch
 * for showing and hiding changes.
 */
export function adoptMarkerStyles(
  editor: HTMLElement,
  config: ResolvedEditorConfig,
  signal: AbortSignal,
) {
  restoreAttributeOnAbort(editor, HIDE_CHANGES_ATTRIBUTE, signal);
  restoreAttributeOnAbort(editor, SHOW_BLOCK_MARKERS_ATTRIBUTE, signal);
  restoreAttributeOnAbort(editor, SHARED_COLORS_ATTRIBUTE, signal);
  const root = editor.getRootNode();
  const scope = isShadowRoot(root) ? root : editor.ownerDocument;
  // A constructed sheet can only be adopted within the document whose window created it.
  const view = editor.ownerDocument.defaultView;
  if (!view) {
    return {
      reflectShowChanges: (shouldShow: boolean) =>
        editor.toggleAttribute(HIDE_CHANGES_ATTRIBUTE, !shouldShow),
    };
  }

  const deletion = getMarkerSelector(config.markers, "del");
  const insertion = getMarkerSelector(config.markers, "ins");
  const stylesText = createBehaviorStyles(insertion, deletion);
  const sheet = toAdoptableSheet(view, stylesText);
  const defaultSheet = getDefaultSheet(view);
  const sheets = [
    sheet,
    ...config.stylesheets.map((stylesheet) => toAdoptableSheet(view, stylesheet)),
  ];
  // At equal specificity later sheets win, so every other adopted sheet overrides the default one.
  adoptSheets(scope, defaultSheet, sheets);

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
  const refreshHiddenContainers = () => {
    const next = getDeletedContainerPaths(editor, deletion, host);
    if (next !== containers) {
      containers = next;
      replaceStyles();
    }
  };
  const refresh = (records: MutationRecord[]) => {
    applyStyleAttributes(records, config.markers);
    if (editor.hasAttribute(HIDE_CHANGES_ATTRIBUTE)) {
      refreshHiddenContainers();
    }
  };
  // Markers the page adds or changes get their style attributes whether changes are shown or not.
  const observer = new MutationObserver(refresh);
  observer.observe(editor, {
    subtree: true,
    childList: true,
    characterData: true,
    attributeFilter: ["class", "data-change-id", "data-user-id", "contenteditable"],
  });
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
    removeAdoptedSheets(scope, defaultSheet, sheets);
  });

  return {
    reflectShowChanges(shouldShow: boolean) {
      if (shouldShow) {
        editor.removeAttribute(HIDE_CHANGES_ATTRIBUTE);
        return;
      }
      editor.setAttribute(HIDE_CHANGES_ATTRIBUTE, id);
      refreshHiddenContainers();
    },
  };
}
