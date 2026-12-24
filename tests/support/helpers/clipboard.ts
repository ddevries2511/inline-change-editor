import type { Page } from "@playwright/test";

/**
 * Puts the given HTML on the clipboard by copying it from a temporary element outside the editor.
 * Synthetic clipboard events can't be used, as Firefox ignores their data.
 */
export async function copyToClipboard(page: Page, html: string) {
  await page.evaluate((markup) => {
    const source = document.createElement("div");
    source.id = "clipboard-source";
    source.innerHTML = markup;
    document.body.append(source);
  }, html);

  const source = page.locator("#clipboard-source");
  await source.selectText();
  await page.keyboard.press("ControlOrMeta+C");
  await source.evaluate((element) => element.remove());
}

/** Reads the clipboard text by pasting it into a temporary textarea outside the editor. */
export async function readClipboardText(page: Page) {
  const target = page.locator("#clipboard-target");

  await page.evaluate(() => {
    const textarea = document.createElement("textarea");
    textarea.id = "clipboard-target";
    document.body.append(textarea);
  });

  await target.press("ControlOrMeta+V");

  const text = await target.inputValue();
  await target.evaluate((textarea) => textarea.remove());

  return text;
}

/**
 * Reads the clipboard's HTML and plain text from a paste into a temporary editable element outside
 * the editor, canceling the paste so neither flavor is altered by insertion.
 */
export async function readClipboard(page: Page) {
  await page.evaluate(() => {
    const target = document.createElement("div");
    target.id = "clipboard-reader";
    target.contentEditable = "true";
    target.addEventListener("paste", (event) => {
      event.preventDefault();
      target.dataset.html = event.clipboardData?.getData("text/html");
      target.dataset.text = event.clipboardData?.getData("text/plain");
    });
    document.body.append(target);
  });

  const target = page.locator("#clipboard-reader");
  await target.press("ControlOrMeta+V");
  return target.evaluate((element) => {
    element.remove();
    return { html: element.dataset.html ?? "", text: element.dataset.text ?? "" };
  });
}

/**
 * Runs clipboard HTML through the paste sanitizer without pasting it into an editor.
 *
 * @returns The sanitized markup and its text content.
 */
export async function sanitizePaste(page: Page, html: string) {
  return page.evaluate(async (markup) => {
    const source = "/src/clipboard/paste.ts";
    const { createPasteContent }: typeof import("@/clipboard/paste") = await import(source);
    const data = new DataTransfer();
    data.setData("text/html", markup);
    const container = document.createElement("div");
    container.append(createPasteContent(document, data));
    return { html: container.innerHTML, text: container.textContent };
  }, html);
}
