import { test } from "@fixtures/editor";
import { getChangeId, markerSelector } from "@helpers/changes";
import { pressRepeatedly } from "@helpers/keyboard";
import { expectCaretAt, placeCaret } from "@helpers/selection";
import { CUSTOM_ICE_CONFIG, MOCK_USER, PARAGRAPH_TEXT, SECOND_USER, TEXT_CONTENT } from "@mocks";
import { expect } from "@playwright/test";

const CUSTOM_INSERTION = markerSelector("ins", CUSTOM_ICE_CONFIG.markers);
const CUSTOM_DELETION = markerSelector("del", CUSTOM_ICE_CONFIG.markers);
const CUSTOM_TEXT_DELETION = `${CUSTOM_DELETION}:not([data-ice-block-tag])`;

test.describe("deletion behavior", () => {
  test.describe("caret positioning", () => {
    test("it places the caret after consecutive forward deletions", async ({
      page,
      paragraph,
      deletions,
    }) => {
      await placeCaret(paragraph, "start");
      await pressRepeatedly(page, "Delete", 3);

      // Each Delete advances the caret past the growing marker, outside the deleted text.
      await expect(deletions).toHaveText("par");
      await expect(paragraph).toHaveText(PARAGRAPH_TEXT);
      await expectCaretAt(paragraph, "par".length);

      await pressRepeatedly(page, "Delete", "agraph\nb".length);

      // The block boundary is tracked; the next Delete marks the first letter of bold text.
      await expect(paragraph).toHaveText(`${PARAGRAPH_TEXT}bold text`);
      await expect(deletions).toHaveText([PARAGRAPH_TEXT, "", "b"]);
      await expect(deletions.nth(1)).toHaveAttribute("data-ice-block-tag", "p");
      await expectCaretAt(paragraph, `${PARAGRAPH_TEXT}b`.length);
    });

    test("it places the caret before a backward deletion", async ({
      page,
      paragraph,
      deletions,
    }) => {
      await placeCaret(paragraph, "end");
      await pressRepeatedly(page, "Backspace", 3);

      // Backspace retains the deleted suffix but moves the caret before it, outside the marker.
      await expect(deletions).toHaveText("aph");
      await expect(paragraph).toHaveText(PARAGRAPH_TEXT);
      await expectCaretAt(paragraph, "paragr".length);
    });
  });

  test.describe("navigation around existing changes", () => {
    test("it skips an existing deletion when deleting forward", async ({
      page,
      paragraph,
      deletions,
    }) => {
      await placeCaret(paragraph, "pa".length);
      await pressRepeatedly(page, "Shift+ArrowRight", "ra".length);
      await page.keyboard.press("Backspace");
      await expectCaretAt(paragraph, "pa".length);

      // Delete before the deletion marks the next live character instead of re-measuring "ra".
      await page.keyboard.press("Delete");

      await expect(deletions).toHaveText(["rag"]);
      await expect(paragraph).toHaveText(PARAGRAPH_TEXT);
      await expectCaretAt(paragraph, "parag".length);
    });

    test("it skips an existing deletion when deleting backward", async ({
      page,
      paragraph,
      deletions,
    }) => {
      await placeCaret(paragraph, "pa".length);
      await pressRepeatedly(page, "Shift+ArrowRight", "ra".length);
      await page.keyboard.press("Backspace");
      // Browsers may keep the caret inside the deletion at its end; both positions must skip it.
      await pressRepeatedly(page, "ArrowRight", "ra".length);

      // Backspace after the deletion marks the previous live character instead of re-measuring "ra".
      await page.keyboard.press("Backspace");

      await expect(deletions).toHaveText(["ara"]);
      await expect(paragraph).toHaveText(PARAGRAPH_TEXT);
      await expectCaretAt(paragraph, "p".length);
    });

    test("it skips adjacent authors' deletions in either direction without skipping live text", async ({
      customEditor,
    }) => {
      const { host, executeCommand, undo } = customEditor;
      await host.evaluate((element) => {
        element.innerHTML = `ab<span class="custom-delete" data-change-id="1" data-user-id="other">x</span><span class="custom-delete" data-change-id="2" data-user-id="another">y</span>cd`;
        element.focus();
        element.ownerDocument.getSelection()?.collapse(element, 1);
      });
      const deletions = host.locator(CUSTOM_DELETION);
      expect(await executeCommand("deleteContentForward")).toBe(true);
      await expect(deletions).toHaveText(["x", "y", "c"]);
      await expectCaretAt(host, "abxyc".length);

      expect(await undo()).toBe(true);
      await host.evaluate((element) => element.ownerDocument.getSelection()?.collapse(element, 3));
      expect(await executeCommand("deleteContentBackward")).toBe(true);
      await expect(deletions).toHaveText(["b", "x", "y"]);
      await expectCaretAt(host, "a".length);

      // The end of the leading text is visually the same position as offset 1 in the host.
      expect(await undo()).toBe(true);
      await host.evaluate((element) =>
        element.ownerDocument.getSelection()?.collapse(element.firstChild, 2),
      );
      expect(await executeCommand("deleteContentForward")).toBe(true);
      await expect(deletions).toHaveText(["x", "y", "c"]);
    });
  });

  test.describe("coalescing and non-editable content", () => {
    test("it merges consecutive deletions into a single element", async ({
      page,
      paragraph,
      deletions,
    }) => {
      await placeCaret(paragraph, "end");
      await pressRepeatedly(page, "Backspace", 4);

      // Backspacing right to left keeps the original character order in one flat deletion.
      await expect(deletions).toHaveText(["raph"]);
      await expect(deletions.locator(markerSelector("del"))).toHaveCount(0);
      await expect(paragraph).toHaveText(PARAGRAPH_TEXT);
    });

    test("it does not create a deletion within an insertion", async ({
      page,
      editor,
      paragraph,
      insertions,
      deletions,
    }) => {
      await placeCaret(paragraph, "end");
      await editor.pressSequentially(TEXT_CONTENT);
      await pressRepeatedly(page, "Backspace", " text".length);

      // Removing part of one's own insertion shortens it without recording a deletion.
      await expect(insertions).toHaveText("dynamic");
      await expect(deletions).toHaveCount(0);
      await expect(paragraph).toHaveText(`${PARAGRAPH_TEXT}dynamic`);

      await pressRepeatedly(page, "Backspace", "dynamic".length);

      // Removing the last inserted character also removes the now-empty marker.
      await expect(insertions).toHaveCount(0);
      await expect(deletions).toHaveCount(0);
      await expect(paragraph).toHaveText(PARAGRAPH_TEXT);
    });

    test("it deletes a non-editable widget as a single unit", async ({
      page,
      paragraph,
      deletions,
    }) => {
      const setContent = () =>
        paragraph.evaluate((element) => {
          element.innerHTML = 'ab<span contenteditable="false">W</span>cd';
        });
      const widget = paragraph.locator('[contenteditable="false"]');
      const widgetContents = widget.locator("*");

      await setContent();
      await paragraph.evaluate((element) => {
        const { firstChild, lastChild } = element;
        if (!firstChild || !lastChild) {
          throw new Error("Expected text around the widget");
        }
        element.closest<HTMLElement>("[contenteditable=true]")?.focus();
        window.getSelection()?.setBaseAndExtent(firstChild, 1, lastChild, 1);
      });
      await page.keyboard.press("Delete");

      // The widget is wrapped whole inside one deletion; nothing is inserted into it.
      await expect(deletions).toHaveCount(1);
      await expect(deletions).toHaveText("bWc");
      await expect(deletions.locator('[contenteditable="false"]')).toHaveCount(1);
      await expect(widgetContents).toHaveCount(0);

      await setContent();
      await paragraph.evaluate((element) => {
        if (!element.lastChild) {
          throw new Error("Expected text after the widget");
        }
        element.closest<HTMLElement>("[contenteditable=true]")?.focus();
        window.getSelection()?.collapse(element.lastChild, 0);
      });
      await page.keyboard.press("Backspace");

      await expect(deletions).toHaveCount(1);
      await expect(deletions).toHaveText("W");
      await expect(widgetContents).toHaveCount(0);
    });
  });

  test.describe("range and cross-author deletions", () => {
    test("it marks a selection across paragraphs as one change with the one before it", async ({
      page,
      customEditor,
    }) => {
      const { host, executeCommand } = customEditor;
      const deletion = host.locator(CUSTOM_TEXT_DELETION);
      await host.evaluate((element) => {
        element.innerHTML = "<p>one</p><p>two</p><p>three</p>";
      });
      await placeCaret(host.getByRole("paragraph").first(), "end");
      await page.keyboard.press("Backspace");
      const changeId = await getChangeId(deletion);

      await host.evaluate((element) => {
        const [first, , third] = element.querySelectorAll("p");
        if (!first || !third?.firstChild) {
          throw new Error("Expected three paragraphs");
        }
        const selection = element.ownerDocument.getSelection();
        selection?.setBaseAndExtent(first, first.childNodes.length, third.firstChild, "thr".length);
      });
      // Unlike the Delete key in WebKit, the command leaves the caret after a deleted selection.
      expect(await executeCommand("deleteContentForward")).toBe(true);

      // Text markers and deleted boundaries share one ID; the earlier deletion keeps its ID.
      await expect(host.getByRole("paragraph")).toHaveCount(1);
      await expect(deletion).toHaveText(["e", "two", "thr"]);
      await expect(deletion.first()).toHaveAttribute("data-change-id", changeId);
      const newChangeId = await getChangeId(deletion.nth(1));
      await expect(deletion.nth(2)).toHaveAttribute("data-change-id", newChangeId);
      await expectCaretAt(host, "onetwothr".length);

      await host.press("ControlOrMeta+Z");
      await expect(host.getByRole("paragraph")).toHaveText(["one", "two", "three"]);
      await expect(deletion).toHaveText("e");
    });

    test("it keeps another author's insertion inside a deletion across paragraphs", async ({
      customEditor,
    }) => {
      const { host, executeCommand, setUser } = customEditor;
      await host.evaluate((element) => {
        element.innerHTML = "<p>alpha</p><p>gamma</p>";
      });
      await setUser(SECOND_USER);
      await placeCaret(host.getByRole("paragraph").first(), "end");
      await host.pressSequentially(" beta");
      await setUser(MOCK_USER);
      const original = await host.innerHTML();

      await host.evaluate((element) => {
        const [first, second] = element.querySelectorAll("p");
        if (!first?.firstChild || !second?.firstChild) {
          throw new Error("Expected two paragraphs");
        }
        const selection = element.ownerDocument.getSelection();
        selection?.setBaseAndExtent(
          first.firstChild,
          "alp".length,
          second.firstChild,
          "gam".length,
        );
      });
      expect(await executeCommand("deleteContentForward")).toBe(true);

      // Text markers on either side of the deleted block boundary keep the insertion's author.
      const deletion = host.locator(CUSTOM_TEXT_DELETION);
      const insertion = deletion.first().locator(CUSTOM_INSERTION);
      await expect(deletion).toHaveText(["ha beta", "gam"]);
      await expect(insertion).toHaveJSProperty("textContent", " beta");
      await expect(insertion).toHaveAttribute("data-user-id", SECOND_USER.id);
      await expectCaretAt(host, "alpha betagam".length);

      await host.press("ControlOrMeta+Z");
      await expect(host).toHaveJSProperty("innerHTML", original);
    });
  });
});
