import { getMarkerAt, getMarkerSelector } from "@/changes/markers";
import { LAYOUT, getParentElement, hasContent } from "@/dom/elements";
import type { MarkerContext } from "~/types/changes";

/**
 * Replaces an insertion with a plain span that keeps its typed spaces and line breaks visible
 * outside the editor, without the marker's tag, class or metadata.
 */
function unwrapInsertion(doc: Document, insertion: Node) {
  const span = doc.createElement("span");
  span.style.whiteSpace = "pre-wrap";
  span.append(...insertion.childNodes);
  return span;
}

/** Wraps copied content in the inline formatting it inherits within its block. */
function wrapInlineAncestors(context: MarkerContext, range: Range, content: DocumentFragment) {
  const doc = context.editor.ownerDocument;
  const insertion = getMarkerSelector(context.config.markers, "ins");
  let wrapped: Node = content;
  for (
    let element = getParentElement(range.commonAncestorContainer);
    element && element !== context.editor && !element.matches(LAYOUT);
    element = element.parentElement
  ) {
    const wrapper = element.matches(insertion)
      ? unwrapInsertion(doc, element.cloneNode())
      : element.cloneNode();
    wrapper.appendChild(wrapped);
    wrapped = wrapper;
  }
  const result = doc.createDocumentFragment();
  result.append(wrapped);
  return result;
}

/**
 * Clones a selection as it currently reads: without deleted content and with insertions unwrapped,
 * so pasting it doesn't restore deleted text or copy change metadata.
 *
 * @returns The content to copy, or undefined if the browser's own copy can be kept because the
 *   selection has no changes or consists only of deleted content.
 */
export function getCurrentContent(context: MarkerContext, range: Range) {
  if (getMarkerAt(context, range.commonAncestorContainer, "del")) {
    return;
  }
  const doc = context.editor.ownerDocument;
  const content = range.cloneContents();
  const deletions = content.querySelectorAll(getMarkerSelector(context.config.markers, "del"));
  const insertions = content.querySelectorAll(getMarkerSelector(context.config.markers, "ins"));
  const inserted = getMarkerAt(context, range.commonAncestorContainer, "ins");
  if (!deletions.length && !insertions.length && !inserted) {
    return;
  }

  for (const deletion of deletions) {
    deletion.remove();
  }
  for (const insertion of insertions) {
    insertion.replaceWith(unwrapInsertion(doc, insertion));
  }
  if (!hasContent(content)) {
    return;
  }
  return wrapInlineAncestors(context, range, content);
}

/**
 * Reads the text the browser would copy. `innerText` needs a rendered element to apply CSS line
 * breaks, so the container is shown out of view outside the editor for the moment. Like a native
 * copy, no-break spaces become ordinary spaces.
 */
function getRenderedText(container: HTMLElement) {
  const { documentElement } = container.ownerDocument;
  Object.assign(container.style, {
    position: "fixed",
    top: "0",
    left: "0",
    opacity: "0",
    pointerEvents: "none",
  });
  documentElement.append(container);
  try {
    return container.innerText.replaceAll("\u00a0", " ");
  } finally {
    container.remove();
  }
}

/** Writes content built by {@link getCurrentContent} to a canceled copy or cut as HTML and text. */
export function writeClipboard(data: DataTransfer, content: DocumentFragment) {
  const container = content.ownerDocument.createElement("div");
  container.append(content);
  data.setData("text/html", container.innerHTML);
  data.setData("text/plain", getRenderedText(container));
}
