import createDOMPurify from "dompurify";
import { BLOCKS, isLayoutWhitespace, STRUCTURAL_BLOCKS } from "@/dom/elements";
import type { ContentContainer } from "~/types/dom";

/** Elements whose inline formatting or media can be preserved on paste. */
const INLINE = `b, strong, i, em, u, s, del, ins, small, code, sub, sup, mark, br, a, abbr, bdi, bdo, cite, dfn, kbd, q, ruby, rp, rt, samp, time, var, wbr, data, img, video, audio, source`;

/** Elements whose entire subtree must be omitted rather than unwrapped, including form controls. */
const EXCLUDED = [
  "script",
  "style",
  "template",
  "iframe",
  "object",
  "title",
  "noscript",
  "button",
  "select",
  "textarea",
];

const SANITIZE_OPTIONS = {
  ALLOW_ARIA_ATTR: false,
  ALLOW_DATA_ATTR: false,
  ALLOWED_ATTR: ["href", "src", "alt", "title", "dir", "value", "datetime", "cite"],
  ADD_FORBID_CONTENTS: EXCLUDED,
  FORBID_TAGS: EXCLUDED,
  RETURN_DOM_FRAGMENT: true as const,
};

const purifiers = new WeakMap<Window, ReturnType<typeof createDOMPurify>>();

/** Whitespace that HTML collapses. Unlike `\s`, it excludes no-break and other Unicode spaces. */
const COLLAPSIBLE_WHITESPACE = /[\t\n\f\r ]+/g;

/** Elements that start a new line once unwrapped, including the rows of a flattened table. */
const LINES = `${BLOCKS}, ${STRUCTURAL_BLOCKS}, table, caption, tr`;

/** Sanitizes clipboard HTML into a DOM fragment before editor-specific normalization. */
function sanitizeClipboardHtml(doc: Document, html: string) {
  const view = doc.defaultView;
  if (!view) {
    throw new Error("Cannot sanitize clipboard HTML without a document window");
  }

  let purifier = purifiers.get(view);
  if (!purifier) {
    purifier = createDOMPurify(view);
    purifiers.set(view, purifier);
  }
  if (!purifier.isSupported) {
    throw new Error("DOMPurify is not supported in this document window");
  }

  const fragment = purifier.sanitize(html, SANITIZE_OPTIONS);
  if (!fragment) {
    throw new Error("DOMPurify could not parse clipboard HTML");
  }
  return fragment;
}

/** Converts each plain-text line ending into a single editable break. */
function createPlainTextFragment(doc: Document, text: string) {
  const result = doc.createDocumentFragment();
  for (const [index, line] of text.split(/\r\n?|\n/).entries()) {
    if (index) {
      result.append(doc.createElement("br"));
    }
    result.append(line);
  }
  return result;
}

/** Rebuilds an inline element with only attributes supported by the editor. */
function createInlineElement(doc: Document, source: HTMLElement) {
  const element = doc.createElement(source.localName);
  const attribute = source.localName === "a" ? "href" : "src";
  const url = source.getAttribute(attribute);
  if (url) {
    element.setAttribute(attribute, url);
  }
  if (source instanceof HTMLImageElement) {
    element.setAttribute("alt", source.alt);
  }
  if (source instanceof HTMLMediaElement) {
    element.setAttribute("controls", "");
  }
  if (source.matches("abbr")) {
    const title = source.getAttribute("title");
    if (title) {
      element.setAttribute("title", title);
    }
  }
  if (source.matches("bdo")) {
    const direction = source.getAttribute("dir");
    if (direction === "ltr" || direction === "rtl") {
      element.setAttribute("dir", direction);
    }
  }
  if (source.matches("data")) {
    const value = source.getAttribute("value");
    if (value) {
      element.setAttribute("value", value);
    }
  }
  if (source.matches("time")) {
    const datetime = source.getAttribute("datetime");
    if (datetime) {
      element.setAttribute("datetime", datetime);
    }
  }
  if (source.matches("q, ins, del")) {
    const cite = source.getAttribute("cite");
    if (cite) {
      element.setAttribute("cite", cite);
    }
  }
  return element;
}

/**
 * Separates unwrapped blocks and table rows by line breaks, without adding a leading or duplicate
 * break, and table cells within a row by tabs.
 */
function appendSeparator(source: HTMLElement, target: ContentContainer) {
  if (source.matches("td, th")) {
    if (source.previousElementSibling) {
      target.append("\t");
    }
    return;
  }
  if (source.matches(LINES) && target.lastChild && !(target.lastChild instanceof HTMLBRElement)) {
    target.append(target.ownerDocument.createElement("br"));
  }
}

/** Copies supported inline descendants, normalizing HTML whitespace outside preformatted text. */
function copyChildren(
  source: ParentNode,
  target: ContentContainer,
  shouldPreserveWhitespace = false,
) {
  for (const child of source.childNodes) {
    if (child instanceof Text) {
      if (shouldPreserveWhitespace) {
        target.append(child.data);
      } else if (!isLayoutWhitespace(child)) {
        target.append(child.data.replace(COLLAPSIBLE_WHITESPACE, " "));
      }
      continue;
    }
    if (!(child instanceof HTMLElement)) {
      continue;
    }

    if (!child.matches(INLINE)) {
      appendSeparator(child, target);
      copyChildren(child, target, shouldPreserveWhitespace || child.localName === "pre");
      continue;
    }

    const element = createInlineElement(target.ownerDocument, child);
    copyChildren(child, element, shouldPreserveWhitespace);
    target.append(element);
  }
}

/** Copies the supported inline content of parsed markup into a new fragment. */
function createSanitizedFragment(doc: Document, source: ParentNode) {
  const result = doc.createDocumentFragment();
  copyChildren(source, result);
  return result;
}

/**
 * Sanitizes markup like a rich paste: only inline formatting and media remain, and blocks and table
 * rows become lines, with table cells separated by tabs.
 */
export function createHtmlContent(doc: Document, html: string) {
  return createSanitizedFragment(doc, sanitizeClipboardHtml(doc, html));
}

/**
 * Builds a fragment for a tracked paste, preferring plain text when there is no inline markup.
 * Tables are flattened into lines of tab-separated cells, as their structure can't be tracked.
 */
export function createPasteContent(doc: Document, data: DataTransfer) {
  const source = sanitizeClipboardHtml(doc, data.getData("text/html"));
  const plain = data.getData("text/plain");
  if (plain && !source.querySelector(INLINE)) {
    return createPlainTextFragment(doc, plain);
  }
  return createSanitizedFragment(doc, source);
}
