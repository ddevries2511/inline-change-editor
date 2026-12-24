import { placeCaret } from "@helpers/selection";
import type { Locator } from "@playwright/test";
import type { HistoryAction } from "~/types/history";
import type { NativeReplacement } from "~/types/tests";

/** Sends a browser-menu history request without a shortcut and reports whether it was handled. */
export async function requestHistory(target: Locator, inputType: HistoryAction) {
  return target.evaluate((element, type) => {
    const init = { inputType: type, bubbles: true, cancelable: true };
    const event = new InputEvent("beforeinput", init);
    element.dispatchEvent(event);
    return event.defaultPrevented;
  }, inputType);
}

/** Seeds existing text without triggering tracking as `fill` or typing would. */
export async function setInitialText(target: Locator, text: string) {
  await target.evaluate((element, value) => {
    element.textContent = value;
  }, text);
}

/** Simulates a non-cancelable native deletion of an atomic element. */
export async function deleteNativeElement(target: Locator, selector: string) {
  await target.evaluate((element, query) => {
    const node = element.querySelector(query);
    const selection = element.ownerDocument.getSelection();
    if (!node || !selection) {
      throw new Error(`Expected a node matching "${query}"`);
    }

    const range = element.ownerDocument.createRange();
    range.selectNode(node);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);

    const init = { bubbles: true, inputType: "deleteContentBackward", cancelable: false };
    element.dispatchEvent(new InputEvent("beforeinput", init));
    node.remove();
    element.dispatchEvent(new InputEvent("input", init));
  }, selector);
}

/** Simulates a non-cancelable native deletion of the break between adjacent paragraphs. */
export async function joinNativeParagraphs(target: Locator) {
  await target.evaluate((element) => {
    const paragraphs = element.querySelectorAll(":scope > p");
    const [first, second] = paragraphs;
    const selection = element.ownerDocument.getSelection();
    if (!first || !second || !selection) {
      throw new Error("Expected two paragraphs");
    }

    const range = element.ownerDocument.createRange();
    range.setStart(second, 0);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);

    const init = { bubbles: true, inputType: "deleteContentBackward", cancelable: false };
    element.dispatchEvent(new InputEvent("beforeinput", init));
    first.append(...second.childNodes);
    second.remove();
    selection.collapse(first, first.childNodes.length);
    element.dispatchEvent(new InputEvent("input", init));
  });
}

/**
 * Playwright's `dispatchEvent` creates plain events for input. Dispatch a real `InputEvent` in the
 * same task as the mutation so the observer can still read it without `beforeinput`.
 */
async function replaceNativeText(target: Locator, change: NativeReplacement, composing: boolean) {
  await target.evaluate(
    (element, { from, to, beforeInput = true, isComposing }) => {
      const selection = window.getSelection();
      const text = element.firstChild;
      if (!selection || !(text instanceof Text)) {
        throw new Error("Expected editable text");
      }

      const start = isComposing ? text.length - from.length : 0;
      if (text.substringData(start, from.length) !== from) {
        throw new Error(`Expected to replace "${from}" in "${text.data}"`);
      }

      const init = {
        bubbles: true,
        inputType: isComposing ? "insertCompositionText" : "insertReplacementText",
        data: beforeInput ? to : null,
        isComposing,
      };
      selection.collapse(text, start + from.length);
      if (beforeInput) {
        element.dispatchEvent(new InputEvent("beforeinput", init));
      }
      text.replaceData(start, from.length, to);
      selection.collapse(text, start + to.length);
      element.dispatchEvent(new InputEvent("input", init));
    },
    { ...change, isComposing: composing },
  );
}

/** Replaces the leading word or phrase as a browser autocorrection. */
export async function autocorrect(target: Locator, change: NativeReplacement) {
  await target.selectText();
  await replaceNativeText(target, change, false);
}

/** Leaves the final IME candidate uncommitted so tests can inspect the composition in progress. */
export async function startComposition(target: Locator, candidates: string[]) {
  await placeCaret(target, "end");
  await target.evaluate((element) =>
    element.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })),
  );
  let from = "";
  for (const to of candidates) {
    await replaceNativeText(target, { from, to }, true);
    from = to;
  }
}

/** Commits the candidate already present in the editing host. */
export async function commitComposition(target: Locator, data: string) {
  await target.evaluate((element, committed) => {
    const init = { bubbles: true, data: committed };
    element.dispatchEvent(new CompositionEvent("compositionend", init));
  }, data);
}
