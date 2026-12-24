import { test } from "@fixtures/editor";
import { getChangeId, markerSelector, textWithout } from "@helpers/changes";
import { pressRepeatedly } from "@helpers/keyboard";
import { expectCaretAt, placeCaret } from "@helpers/selection";
import { PARAGRAPH_TEXT, TEXT_CONTENT } from "@mocks";
import { expect } from "@playwright/test";

test.describe("insertion behavior", () => {
  test.describe("insertion placement and change merging", () => {
    test("it places the caret after an insertion", async ({ editor, paragraph, insertions }) => {
      await placeCaret(paragraph, "para".length);
      await editor.pressSequentially(TEXT_CONTENT);

      // Inserting mid-word leaves the caret between the new text and the original suffix.
      await expect(insertions).toHaveText(TEXT_CONTENT);
      await expect(paragraph).toHaveText(`para${TEXT_CONTENT}graph`);
      await expectCaretAt(paragraph, `para${TEXT_CONTENT}`.length);
    });

    test("it merges consecutive insertions into a single element", async ({
      editor,
      paragraph,
      insertions,
    }) => {
      await placeCaret(paragraph, "end");
      await editor.pressSequentially(TEXT_CONTENT);

      // Each keystroke extends the same marker rather than creating siblings or nested insertions.
      await expect(insertions).toHaveText([TEXT_CONTENT]);
      await expect(insertions.locator(markerSelector("ins"))).toHaveCount(0);
      await expect(paragraph).toHaveText(`${PARAGRAPH_TEXT}${TEXT_CONTENT}`);
    });

    test("it splits a deletion and adds an insertion", async ({
      page,
      editor,
      paragraph,
      insertions,
      deletions,
    }) => {
      await placeCaret(paragraph, "end");
      await pressRepeatedly(page, "Backspace", 5);

      // Backspacing over "graph" creates the single change that typing will split.
      await expect(deletions).toHaveText("graph");
      const changeId = await getChangeId(deletions);

      await placeCaret(deletions, "gr".length);
      await editor.pressSequentially(TEXT_CONTENT);

      // Typing between "gr" and "aph" puts the new insertion outside both deleted fragments.
      await expect(deletions).toHaveText(["gr", "aph"]);
      await expect(insertions).toHaveText(TEXT_CONTENT);
      await expect(deletions.locator(markerSelector("ins"))).toHaveCount(0);
      await expect(paragraph).toHaveText(`paragr${TEXT_CONTENT}aph`);

      // Splitting the markup must not turn the original deletion into two independent changes.
      await expect(deletions.first()).toHaveAttribute("data-change-id", changeId);
      await expect(deletions.last()).toHaveAttribute("data-change-id", changeId);
    });

    test("it replaces a selection with typed text in a single undo step", async ({
      page,
      editor,
      paragraph,
      insertions,
      deletions,
    }) => {
      await placeCaret(paragraph, "para".length);
      await page.keyboard.press("Shift+End");
      await editor.pressSequentially("xyz");

      // The selection is kept as a deletion, followed by the text the browser inserted.
      await expect(deletions).toHaveText(["graph"]);
      await expect(insertions).toHaveText(["xyz"]);
      await expect(paragraph).toHaveText("paragraphxyz");
      await expectCaretAt(paragraph, "paragraphxyz".length);

      await editor.press("ControlOrMeta+Z");
      await expect(paragraph).toHaveJSProperty("innerHTML", PARAGRAPH_TEXT);
    });
  });

  test.describe("whitespace preservation", () => {
    test("it stores typed spaces as plain spaces", async ({ editor, paragraph, insertions }) => {
      await placeCaret(paragraph, "end");
      await editor.pressSequentially(" a  b ");

      // Browsers type no-break spaces to keep them visible; markers use `pre-wrap` instead.
      await expect(insertions).toHaveJSProperty("textContent", " a  b ");
    });

    test("it extends one insertion with plain spaces when typing inside a word", async ({
      editor,
      paragraph,
      insertions,
    }) => {
      await placeCaret(paragraph, "para".length);
      await editor.pressSequentially(" a b ");

      // After the first character, browsers type into the insertion or, like Firefox, right
      // after it with no-break spaces; either way the text joins the insertion as typed.
      await expect(insertions).toHaveJSProperty("textContent", " a b ");
      await expect(paragraph).toHaveJSProperty("textContent", "para a b graph");
      await expectCaretAt(paragraph, "para a b ".length);

      await editor.press("ControlOrMeta+Z");
      await expect(paragraph).toHaveJSProperty("textContent", PARAGRAPH_TEXT);
      await expect(insertions).toHaveCount(0);
    });

    test("it keeps typed spaces visible without page styles, even when disabled", async ({
      customEditor,
    }) => {
      const { host, setEnabled } = customEditor;
      await placeCaret(host, "end");
      await host.pressSequentially(" a  b");

      // The editor styles its configured insertion markers itself, not just in the demo page.
      await expect(host).toHaveJSProperty("innerText", "start a  b");
      await setEnabled(false);
      await expect(host).toHaveJSProperty("innerText", "start a  b");
    });
  });

  test.describe("transposed input", () => {
    test("it tracks a transpose while keeping the original characters", async ({
      page,
      browserName,
      paragraph,
    }) => {
      test.skip(browserName === "firefox", "Firefox has no transpose command");
      await placeCaret(paragraph, "pa".length);
      // Chromium reports `insertTranspose`, WebKit `insertText`; both are diffed after the edit.
      await page.evaluate(() => document.execCommand("transpose"));

      // Engines differ in how they split the swap, but the edit is fully tracked either way.
      await expect.poll(() => textWithout(paragraph, "del")).toBe("praagraph");
      expect(await textWithout(paragraph, "ins")).toBe(PARAGRAPH_TEXT);
    });
  });
});
