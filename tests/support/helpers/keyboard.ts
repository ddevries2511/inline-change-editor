import type { Locator, Page } from "@playwright/test";

/** Presses the given key a number of times in a row. */
export async function pressRepeatedly(page: Page, key: string, times: number) {
  for (let count = 0; count < times; count++) {
    await page.keyboard.press(key);
  }
}

/** Cancels the next keydown of a key in a capturing listener, before it reaches the editor. */
export async function cancelNextKeydown(target: Locator, key: string) {
  await target.evaluate((element, expected) => {
    const doc = element.ownerDocument;
    const cancel = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== expected) {
        return;
      }
      event.preventDefault();
      doc.removeEventListener("keydown", cancel, true);
    };
    doc.addEventListener("keydown", cancel, true);
  }, key);
}
