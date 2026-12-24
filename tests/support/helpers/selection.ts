import { markerSelector } from "@helpers/changes";
import { pressRepeatedly } from "@helpers/keyboard";
import { expect, type Locator } from "@playwright/test";
import type { RangeEdge } from "~/types/dom";

/**
 * Collapses Playwright's text selection at either edge or moves a number of caret stops from the
 * start. Use the active keyboard: the paragraph itself is not the editing host.
 */
export async function placeCaret(locator: Locator, position: RangeEdge | number) {
  const page = locator.page();
  await locator.selectText();
  await page.keyboard.press(position === "end" ? "ArrowRight" : "ArrowLeft");
  if (typeof position === "number") {
    await pressRepeatedly(page, "ArrowRight", position);
  }
}

/** Selects a whole image or table, not just its contents as `selectText` would. */
export async function selectNode(locator: Locator) {
  await locator.evaluate((element) => {
    const host = element.closest<HTMLElement>("[contenteditable=true]");
    const selection = window.getSelection();
    if (!host || !selection) {
      throw new Error("Expected a selectable node in an editing host");
    }

    host.focus();
    const range = document.createRange();
    range.selectNode(element);
    selection.removeAllRanges();
    selection.addRange(range);
  });
}

/** Measures the text before the caret without changing the browser's live selection. */
async function getCaretPosition(locator: Locator) {
  return locator.evaluate((element, deletionSelector) => {
    const selection = window.getSelection();
    if (!selection?.isCollapsed || !selection.rangeCount) {
      return null;
    }

    const preceding = selection.getRangeAt(0).cloneRange();
    const node = preceding.endContainer;
    if (!element.contains(node)) {
      return null;
    }

    preceding.setStart(element, 0);
    const container = node instanceof Element ? node : node.parentElement;
    return {
      offset: preceding.toString().length,
      isInsideDeletion: Boolean(container?.closest(deletionSelector)),
    };
  }, markerSelector("del"));
}

/** Waits for a collapsed caret at the expected text offset outside tracked deletions. */
export async function expectCaretAt(locator: Locator, offset: number) {
  await expect.poll(() => getCaretPosition(locator)).toEqual({ offset, isInsideDeletion: false });
}

/** Drags the current selection with the mouse and drops it at the end of the locator. */
export async function dragSelectionToEnd(locator: Locator) {
  await locator.scrollIntoViewIfNeeded();
  const page = locator.page();
  const start = await page.evaluate(() => {
    const bounds = window.getSelection()?.getRangeAt(0).getBoundingClientRect();
    if (!bounds) {
      throw new Error("Expected a selection to drag");
    }
    return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  });
  const target = await locator.boundingBox();
  if (!target) {
    throw new Error("Expected a visible drop target");
  }

  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  // Browsers start a drag only after the pointer has moved a few pixels.
  await page.mouse.move(start.x + 20, start.y, { steps: 5 });
  await page.mouse.move(target.x + target.width - 2, start.y, { steps: 5 });
  await page.mouse.up();
}
