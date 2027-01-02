import { test } from "@fixtures/editor";
import { INSERTION_BACKGROUND, markerSelector } from "@helpers/changes";
import { copyToClipboard } from "@helpers/clipboard";
import { placeCaret } from "@helpers/selection";
import { expect, type Page } from "@playwright/test";

/** Loads the editor in the parent window, but creates the entire editable tree in the frame. */
async function mountFrameEditor(page: Page, inShadowRoot = false) {
  return page.evaluateHandle(async (useShadowRoot) => {
    const source = "/src/InlineChangeEditor.ts";
    const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(source);
    const frame = document.createElement("iframe");
    document.body.prepend(frame);
    const doc = frame.contentDocument;
    if (!doc) {
      throw new Error("Expected a same-origin frame");
    }
    const root = useShadowRoot ? doc.body.attachShadow({ mode: "open" }) : doc.body;
    const host = doc.createElement("div");
    host.id = "frame-editor";
    host.innerHTML = "<p>text</p>";
    root.append(host);
    return new InlineChangeEditor(host);
  }, inShadowRoot);
}

test.describe("editing across iframe realms", () => {
  test("it tracks typing, deletion, rich paste and history in the frame", async ({ page }) => {
    await copyToClipboard(page, "<strong>paste</strong>");
    await mountFrameEditor(page);
    const paragraph = page.frameLocator("iframe").getByRole("paragraph");
    const insertions = paragraph.locator(markerSelector("ins"));
    const deletions = paragraph.locator(markerSelector("del"));

    await placeCaret(paragraph, "end");
    await page.keyboard.type("X");
    await expect(insertions).toHaveText(["X"]);
    await expect(insertions).toHaveCSS("background-color", INSERTION_BACKGROUND);

    await placeCaret(paragraph, "start");
    await page.keyboard.press("Delete");
    await expect(deletions).toHaveText(["t"]);
    await page.keyboard.press("ControlOrMeta+Z");
    await expect(deletions).toHaveCount(0);
    await expect(paragraph).toHaveText("textX");
    await page.keyboard.press("ControlOrMeta+Shift+Z");
    await expect(deletions).toHaveText(["t"]);

    await placeCaret(paragraph, "end");
    await page.keyboard.press("ControlOrMeta+V");
    await expect(insertions.getByRole("strong")).toHaveText("paste");
    await expect(insertions).toHaveText(["Xpaste"]);
  });

  test("it reads the shadow selection and styles page-added markers in the frame's shadow root", async ({
    page,
  }) => {
    const editor = await mountFrameEditor(page, true);
    const host = page.frameLocator("iframe").locator("#frame-editor");
    await host.evaluate((element) => {
      element.insertAdjacentHTML(
        "beforeend",
        '<ins class="ice-insert" data-change-id="1">added</ins>',
      );
      element.focus();
      element.ownerDocument.getSelection()?.collapse(element.lastChild, 0);
    });

    const marker = host.locator(markerSelector("ins"));
    await expect(marker).toHaveAttribute("data-ice-change-type", "ins");
    await expect(marker).toHaveCSS("background-color", INSERTION_BACKGROUND);
    expect(
      await editor.evaluate((instance) => instance.getChangesAt().map(({ id }) => id)),
    ).toEqual(["1"]);

    const sheets = () =>
      host.evaluate(({ ownerDocument: doc }) => ({
        document: doc.adoptedStyleSheets.length,
        shadow: doc.body.shadowRoot?.adoptedStyleSheets.length,
      }));
    expect(await sheets()).toEqual({ document: 0, shadow: 2 });
    await editor.evaluate((instance) => instance.destroy());
    expect(await sheets()).toEqual({ document: 0, shadow: 0 });
  });
});
