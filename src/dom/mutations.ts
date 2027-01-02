import { isElement } from "@/dom/elements";

/** Applies DOM edits from last to first without copying or reordering the batch. */
export function applyInReverse<T>(edits: readonly T[], apply: (edit: T) => void) {
  for (let index = edits.length - 1; index >= 0; index--) {
    apply(edits[index]);
  }
}

/** Reverses a child-list change without cloning the nodes or losing their event listeners. */
function restoreChildren(record: MutationRecord) {
  record.addedNodes.forEach((node) => record.target.removeChild(node));
  record.removedNodes.forEach((node) => record.target.insertBefore(node, record.nextSibling));
}

/** Sets an attribute to a value read earlier, or removes it if it was absent then. */
function writeAttribute(element: Element, name: string, value: string | null) {
  if (value === null) {
    element.removeAttribute(name);
  } else {
    element.setAttribute(name, value);
  }
}

/** Restores an attribute to its current value once `signal` aborts, removing it if absent now. */
export function restoreAttributeOnAbort(element: Element, name: string, signal: AbortSignal) {
  const value = element.getAttribute(name);
  signal.addEventListener("abort", () => writeAttribute(element, name, value));
}

/** Restores an existing attribute or removes one introduced by the edit. */
function restoreAttribute({ target, attributeName, oldValue }: MutationRecord) {
  if (!isElement(target) || !attributeName) {
    throw new Error("Expected an attribute mutation on an element");
  }
  writeAttribute(target, attributeName, oldValue);
}

/** Reverts the latest mutation first so earlier sibling positions are valid again. */
export function restoreMutations(records: readonly MutationRecord[]) {
  applyInReverse(records, (record) => {
    if (record.type === "characterData") {
      record.target.nodeValue = record.oldValue;
    } else if (record.type === "attributes") {
      restoreAttribute(record);
    } else {
      restoreChildren(record);
    }
  });
}
