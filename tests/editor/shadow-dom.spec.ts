import { test } from "@fixtures/editor";
import { markerSelector } from "@helpers/changes";
import { expect } from "@playwright/test";
import type { Locator } from "@playwright/test";
import { DELETION_BACKGROUND, INSERTION_BACKGROUND } from "@/changes/markerStyles";

/**
 * Focuses the shadow editor and selects text offsets in a locator's first text node. Playwright's
 * `selectText` does not focus an editing host inside a shadow root in WebKit.
 */
async function select(locator: Locator, start: number, end = start) {
  await locator.evaluate(
    (element, [from, to]) => {
      const text = element.firstChild;
      if (!text) {
        throw new Error("Expected text");
      }
      element.closest<HTMLElement>("[contenteditable=true]")?.focus();
      window.getSelection()?.setBaseAndExtent(text, from, text, to);
    },
    [start, end],
  );
}

test.describe("shadow DOM behavior", () => {
  test.beforeEach(async ({ page }) => {
    await page.evaluate(async () => {
      const source = "/src/InlineChangeEditor.ts";
      const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(source);
      const shadowHost = document.createElement("div");
      const root = shadowHost.attachShadow({ mode: "open" });
      root.innerHTML = '<div id="shadow-editor"><p>alpha beta</p></div>';
      document.body.prepend(shadowHost);
      const editor = root.getElementById("shadow-editor");
      if (!editor) {
        throw new Error("Expected the shadow editor");
      }
      new InlineChangeEditor(editor);
    });
  });

  test("it returns no selection when composed-range support is unavailable", async ({ page }) => {
    const changes = await page.evaluate(async () => {
      const source = "/src/InlineChangeEditor.ts";
      const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(source);
      const host = document.createElement("div");
      const root = host.attachShadow({ mode: "open" });
      root.innerHTML = '<div contenteditable="true">text</div>';
      document.body.append(host);
      const editorHost = root.firstElementChild;
      const selection = document.getSelection();
      if (!(editorHost instanceof HTMLElement) || !selection) {
        throw new Error("Expected a shadow editor and document selection");
      }

      Object.defineProperty(selection, "getComposedRanges", {
        configurable: true,
        value: undefined,
      });
      const editor = new InlineChangeEditor(editorHost);
      const result = editor.getChangesAt();
      editor.destroy();
      return result;
    });

    expect(changes).toEqual([]);
  });

  test.describe("tracking edits inside a shadow root", () => {
    test("it tracks typing, deletion and undo inside a shadow root", async ({ page }) => {
      const paragraph = page.locator("#shadow-editor").getByRole("paragraph");
      const insertions = paragraph.locator(markerSelector("ins"));
      const deletions = paragraph.locator(markerSelector("del"));

      await select(paragraph, "alpha beta".length);
      await page.keyboard.type("!");
      await expect(insertions).toHaveText(["!"]);

      await select(paragraph, "alpha".length);
      await page.keyboard.press("Backspace");
      await expect(deletions).toHaveText(["a"]);

      // Word deletion measures the boundary through the composed selection.
      await page.keyboard.press("ControlOrMeta+Backspace");
      await expect(deletions).toHaveText(["alpha"]);
      await expect(paragraph).toHaveText("alpha beta!");

      await page.keyboard.press("ControlOrMeta+Z");
      await expect(deletions).toHaveText(["a"]);
    });

    test("it keeps typed spaces visible inside a shadow root", async ({ page }) => {
      const paragraph = page.locator("#shadow-editor").getByRole("paragraph");

      await select(paragraph, "alpha beta".length);
      await page.keyboard.type(" a  b");

      // Document styles don't reach into a shadow root, so the editor adopts its own there.
      await expect(paragraph).toHaveJSProperty("innerText", "alpha beta a  b");
    });
  });

  test.describe("rendering and range deletion", () => {
    test("it highlights both kinds of change inside a shadow root", async ({ page }) => {
      const paragraph = page.locator("#shadow-editor").getByRole("paragraph");
      await select(paragraph, "alpha beta".length);
      await page.keyboard.type("!");
      await select(paragraph, "alpha".length);
      await page.keyboard.press("Backspace");

      await expect(paragraph.locator(markerSelector("ins"))).toHaveCSS(
        "background-color",
        INSERTION_BACKGROUND,
      );
      await expect(paragraph.locator(markerSelector("del"))).toHaveCSS(
        "background-color",
        DELETION_BACKGROUND,
      );
    });

    test("it marks a selected range inside a shadow root as deleted", async ({ page }) => {
      const paragraph = page.locator("#shadow-editor").getByRole("paragraph");
      await select(paragraph, "alpha ".length, "alpha beta".length);
      await page.keyboard.press("Delete");

      await expect(paragraph.locator(markerSelector("del"))).toHaveText(["beta"]);
      await expect(paragraph).toHaveText("alpha beta");
    });
  });
});
