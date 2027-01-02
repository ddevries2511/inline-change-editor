import { test } from "@fixtures/editor";
import { markerSelector } from "@helpers/changes";
import {
  autocorrect,
  commitComposition,
  deleteNativeElement,
  joinNativeParagraphs,
  requestHistory,
  setInitialText,
  startComposition,
} from "@helpers/nativeInput";
import { expectCaretAt, placeCaret } from "@helpers/selection";
import { PARAGRAPH_TEXT } from "@mocks";
import { expect } from "@playwright/test";

test.describe("native input behavior", () => {
  test.describe("composition, autocorrect, and text input", () => {
    test("it tracks only the committed IME text, not the intermediate candidates", async ({
      paragraph,
      insertions,
      deletions,
    }) => {
      await startComposition(paragraph, ["ni", "に"]);

      // The browser displays the latest candidate without tracking the intermediate edits.
      await expect(paragraph).toHaveText(`${PARAGRAPH_TEXT}に`);
      await expect(
        paragraph.locator(`${markerSelector("ins")}, ${markerSelector("del")}`),
      ).toHaveCount(0);

      await commitComposition(paragraph, "に");

      // Committing inserts only the final character and leaves the caret after it.
      await expect(insertions).toHaveText("に");
      await expect(deletions).toHaveCount(0);
      await expectCaretAt(paragraph, `${PARAGRAPH_TEXT}に`.length);
    });

    test("it tracks native autocorrect without marking the unchanged formatted text", async ({
      editor,
    }) => {
      const bold = editor.getByRole("strong");
      await autocorrect(bold, { from: "bold", to: "rich" });

      // Both markers stay inside the formatting, leaving the unchanged suffix outside them.
      await expect(bold.locator(markerSelector("del"))).toHaveText("bold");
      await expect(bold.locator(markerSelector("ins"))).toHaveText("rich");
      await expect(bold).toHaveText("boldrich text");
    });

    test("it does not discard a removed no-break space as source indentation", async ({
      paragraph,
      deletions,
      insertions,
    }) => {
      const original = `left\u00a0right`;
      await setInitialText(paragraph, original);
      await autocorrect(paragraph, { from: original, to: "leftright" });

      await expect(deletions).toHaveText("\u00a0");
      await expect(insertions).toHaveCount(0);
    });

    test("it tracks removed newlines in preformatted text", async ({ editor }) => {
      await editor.evaluate((element) => {
        element.innerHTML = "<pre>left\nright</pre>";
      });

      const pre = editor.locator("pre");
      await autocorrect(pre, { from: "left\nright", to: "leftright" });

      await expect(pre.locator(markerSelector("del"))).toHaveText("\n");
    });

    test("it keeps text typed after a trailing line break on the new line", async ({
      editor,
      paragraph,
      insertions,
      deletions,
    }) => {
      await placeCaret(paragraph, "end");
      await editor.press("Shift+Enter");
      await editor.pressSequentially("new");

      // The text replaces the break holding the empty line open, so it follows the line break.
      await expect(insertions).toHaveText("new");
      await expect(deletions).toHaveCount(0);
      expect(await insertions.evaluate((insertion) => insertion.previousSibling?.nodeName)).toBe(
        "BR",
      );
      await expectCaretAt(paragraph, `${PARAGRAPH_TEXT}new`.length);
    });

    test("it keeps graphemes and the caret intact when autocorrect skips beforeinput", async ({
      paragraph,
      insertions,
      deletions,
    }) => {
      const original = "😀 and red";
      await setInitialText(paragraph, original);
      await autocorrect(paragraph, { from: original, to: "😃 and tan", beforeInput: false });

      // Reconstruct two replacements without splitting either emoji or marking " and ".
      await expect(deletions).toHaveText(["😀", "red"]);
      await expect(insertions).toHaveText(["😃", "tan"]);

      // The caret follows the replacement, counting the retained deleted text in the DOM.
      await expectCaretAt(paragraph, "😀😃 and redtan".length);
    });
  });

  test.describe("native deletion and structural edits", () => {
    test("it tracks native deletion of images and breaks", async ({ paragraph, deletions }) => {
      await paragraph.evaluate((element) => {
        element.innerHTML = 'left<img src="/favicon.svg">middle<br>right';
      });

      await deleteNativeElement(paragraph, "img");
      await deleteNativeElement(paragraph, "br");

      await expect(deletions).toHaveCount(2);
      await expect(deletions.getByRole("img")).toHaveCount(1);
      await expect(deletions.locator("br")).toHaveCount(1);
      await expect(paragraph).toHaveText("leftmiddleright");
    });

    test("it tracks a native paragraph join and can undo it", async ({ editor }) => {
      await editor.evaluate((element) => {
        element.innerHTML = "<p>before</p><p>after</p>";
      });

      await joinNativeParagraphs(editor);

      const paragraphs = editor.locator(":scope > p");
      await expect(paragraphs).toHaveCount(1);
      await expect(editor).toHaveText("beforeafter");
      expect(await requestHistory(editor, "historyUndo")).toBe(true);
      await expect(paragraphs).toHaveCount(2);
      await expect(paragraphs).toHaveText(["before", "after"]);
    });

    test("it tracks a native list join when joining also removes source whitespace", async ({
      editor,
    }) => {
      await editor.evaluate((element) => {
        element.innerHTML = "<ul><li>before</li>\n<li>after</li></ul>";
      });

      await editor.evaluate((element) => {
        const list = element.querySelector("ul");
        const [first, separator, second] = list?.childNodes ?? [];
        const selection = element.ownerDocument.getSelection();
        if (
          !(first instanceof HTMLLIElement)
          || !(separator instanceof Text)
          || !(second instanceof HTMLLIElement)
          || !selection
        ) {
          throw new Error("Expected two list items separated by source whitespace");
        }

        const range = element.ownerDocument.createRange();
        range.setStart(second, 0);
        range.collapse(true);
        selection.removeAllRanges();
        selection.addRange(range);

        const init = { bubbles: true, inputType: "deleteContentBackward", cancelable: false };
        element.dispatchEvent(new InputEvent("beforeinput", init));
        first.append(...second.childNodes);
        separator.remove();
        second.remove();
        selection.collapse(first, first.childNodes.length);
        element.dispatchEvent(new InputEvent("input", init));
      });

      await expect(editor.getByRole("listitem")).toHaveCount(1);
      await expect(editor.locator(`${markerSelector("del")}[data-ice-block-tag="li"]`)).toHaveCount(
        1,
      );
      expect(await requestHistory(editor, "historyUndo")).toBe(true);
      await expect(editor).toHaveJSProperty(
        "innerHTML",
        "<ul><li>before</li>\n<li>after</li></ul>",
      );
    });
  });

  test.describe("record restoration", () => {
    test("it restores a text node from its own record, not the batch's first", async ({ page }) => {
      const result = await page.evaluate(async () => {
        const source = "/src/input/native.ts";
        const { parseNativeEdits }: typeof import("@/input/native") = await import(source);
        const host = document.createElement("div");
        host.innerHTML = "ab<span>x</span>";
        document.body.append(host);
        const [text, span] = host.childNodes;
        const removed = span.firstChild;
        if (!(text instanceof Text) || !(removed instanceof Text)) {
          throw new Error("Bad fixture");
        }

        const observer = new MutationObserver(() => {});
        observer.observe(host, { subtree: true, characterData: true, characterDataOldValue: true });
        removed.data = "y";
        span.remove();
        text.data = "abc";
        // Removed subtrees stay observed until the next microtask, so the batch starts with them.
        const records = observer.takeRecords();
        observer.disconnect();

        const edits = parseNativeEdits(host, records)?.edits ?? [];
        return {
          restored: text.data,
          edits: edits.map((edit) => [edit.range.startOffset, edit.text]),
        };
      });

      expect(result).toEqual({ restored: "ab", edits: [[2, "c"]] });
    });
  });
});
