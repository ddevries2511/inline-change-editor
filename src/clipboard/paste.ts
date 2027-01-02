import type { Config } from "dompurify";
import {
  BLOCKS,
  isBRElement,
  isHTMLElement,
  isLayoutWhitespace,
  isTextNode,
  STRUCTURAL_BLOCKS,
} from "@/dom/elements";
import { createPurifierCache } from "@/dom/sanitize";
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
  ALLOWED_ATTR: [
    "href",
    "src",
    "srcset",
    "type",
    "alt",
    "title",
    "dir",
    "value",
    "datetime",
    "cite",
  ],
  ADD_FORBID_CONTENTS: EXCLUDED,
  FORBID_TAGS: EXCLUDED,
  RETURN_DOM_FRAGMENT: true,
} satisfies Config;

const getClipboardPurifier = createPurifierCache();

/** Whitespace that HTML collapses. Unlike `\s`, it excludes no-break and other Unicode spaces. */
const COLLAPSIBLE_WHITESPACE = /[\t\n\f\r ]+/g;

/** Elements that start a new line once unwrapped, including the rows of a flattened table. */
const LINES = `${BLOCKS}, ${STRUCTURAL_BLOCKS}, table, caption, tr`;

/**
 * Parses and sanitizes untrusted HTML into a DOM fragment before editor-specific normalization.
 *
 * This is the single HTML-sanitization boundary so a native `Document.parseHTML()` path can be
 * swapped in once all target browsers (including Safari) support the Sanitizer API. Any native
 * custom allowlist must include `html`, `head`, and `body` and keep matching semantics
 * (`ALLOW_ARIA_ATTR: false`, `ALLOW_DATA_ATTR: false`, and removing disallowed subtrees).
 */
function sanitizeClipboardHtml(doc: Document, html: string) {
  const view = doc.defaultView;
  if (!view) {
    throw new Error("Cannot sanitize clipboard HTML without a document window");
  }

  const purifier = getClipboardPurifier(view);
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

/** Copies a non-empty attribute from a sanitized source element to its rebuilt copy. */
function copyAttribute(source: HTMLElement, target: HTMLElement, name: string) {
  const value = source.getAttribute(name);
  if (value) {
    target.setAttribute(name, value);
  }
}

/** Rebuilds an inline element with only attributes supported by the editor. */
function createInlineElement(doc: Document, source: HTMLElement) {
  const element = doc.createElement(source.localName);
  switch (source.localName) {
    case "a":
      copyAttribute(source, element, "href");
      break;
    case "img":
      copyAttribute(source, element, "src");
      element.setAttribute("alt", source.getAttribute("alt") ?? "");
      break;
    case "video":
    case "audio":
      copyAttribute(source, element, "src");
      element.setAttribute("controls", "");
      break;
    case "source":
      copyAttribute(source, element, "src");
      copyAttribute(source, element, "srcset");
      copyAttribute(source, element, "type");
      break;
    case "abbr":
      copyAttribute(source, element, "title");
      break;
    case "bdo": {
      const direction = source.getAttribute("dir");
      if (direction === "ltr" || direction === "rtl") {
        element.setAttribute("dir", direction);
      }
      break;
    }
    case "data":
      copyAttribute(source, element, "value");
      break;
    case "time":
      copyAttribute(source, element, "datetime");
      break;
    case "q":
    case "ins":
    case "del":
      copyAttribute(source, element, "cite");
      break;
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
  if (source.matches(LINES) && target.lastChild && !isBRElement(target.lastChild)) {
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
    if (isTextNode(child)) {
      if (shouldPreserveWhitespace) {
        target.append(child.data);
      } else if (!isLayoutWhitespace(child)) {
        target.append(child.data.replace(COLLAPSIBLE_WHITESPACE, " "));
      }
      continue;
    }
    if (!isHTMLElement(child)) {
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
  const html = data.getData("text/html");
  const plain = data.getData("text/plain");
  if (!html) {
    return plain ? createPlainTextFragment(doc, plain) : doc.createDocumentFragment();
  }
  const source = sanitizeClipboardHtml(doc, html);
  if (plain && !source.querySelector(INLINE)) {
    return createPlainTextFragment(doc, plain);
  }
  return createSanitizedFragment(doc, source);
}
