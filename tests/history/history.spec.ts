import { test } from "@fixtures/editor";
import { markerSelector } from "@helpers/changes";
import { copyToClipboard } from "@helpers/clipboard";
import { cancelNextKeydown, pressRepeatedly } from "@helpers/keyboard";
import {
  autocorrect,
  commitComposition,
  requestHistory,
  startComposition,
} from "@helpers/nativeInput";
import { expectCaretAt, placeCaret } from "@helpers/selection";
import { CUSTOM_ICE_CONFIG, PARAGRAPH_TEXT, SECOND_USER, TEXT_CONTENT } from "@mocks";
import { expect } from "@playwright/test";

const UNDO = "ControlOrMeta+Z";
const REDO = "ControlOrMeta+Shift+Z";

test.describe("history behavior", () => {
  test.describe("history steps for tracked edits", () => {
    test("it undoes and redoes uninterrupted typing in one step", async ({
      editor,
      paragraph,
      insertions,
    }) => {
      await placeCaret(paragraph, "para".length);
      await editor.pressSequentially(TEXT_CONTENT);

      // Consecutive keystrokes, including the space, form a single insertion in the middle of the word.
      await expect(insertions).toHaveText([TEXT_CONTENT]);
      await expect(paragraph).toHaveText(`para${TEXT_CONTENT}graph`);
      const afterTyping = await paragraph.innerHTML();

      await editor.press(UNDO);

      // One undo removes the entire insertion and returns the caret to the original gap.
      await expect(paragraph).toHaveJSProperty("innerHTML", PARAGRAPH_TEXT);
      await expectCaretAt(paragraph, "para".length);

      await editor.press(REDO);

      // Redo restores the original marker, including its ID and timestamps, and the final caret.
      await expect(paragraph).toHaveJSProperty("innerHTML", afterTyping);
      await expectCaretAt(paragraph, `para${TEXT_CONTENT}`.length);
    });

    test("it undoes and redoes consecutive backspaces in one step", async ({
      page,
      editor,
      paragraph,
      deletions,
    }) => {
      await placeCaret(paragraph, "end");
      await pressRepeatedly(page, "Backspace", 3);

      // All three backspaces contribute to the same tracked suffix.
      await expect(deletions).toHaveText(["aph"]);
      const afterDeletion = await paragraph.innerHTML();

      await editor.press(UNDO);

      // Undo removes the deletion marker, not its text, and returns the caret to the end.
      await expect(paragraph).toHaveJSProperty("innerHTML", PARAGRAPH_TEXT);
      await expectCaretAt(paragraph, PARAGRAPH_TEXT.length);

      await editor.press(REDO);

      // Redo reinstates the whole deletion and places the caret before it.
      await expect(paragraph).toHaveJSProperty("innerHTML", afterDeletion);
      await expectCaretAt(paragraph, "paragr".length);
    });

    test("it undoes and redoes a rich-text paste over a selection in one step", async ({
      page,
      editor,
      paragraph,
      insertions,
      deletions,
    }) => {
      await copyToClipboard(page, "<strong>phrase</strong>");
      await placeCaret(paragraph, "para".length);
      await editor.press("Shift+End");
      await editor.press("ControlOrMeta+V");

      // Replacing "graph" with bold "phrase" creates two markers for one paste.
      await expect(deletions).toHaveText(["graph"]);
      await expect(insertions).toHaveText(["phrase"]);
      await expect(insertions.getByRole("strong")).toHaveText("phrase");
      const afterPaste = await paragraph.innerHTML();

      await editor.press(UNDO);

      // Undo removes both markers together, restoring the original unformatted text.
      await expect(paragraph).toHaveJSProperty("innerHTML", PARAGRAPH_TEXT);

      await editor.press(REDO);

      // Redo restores both changes and the pasted formatting in one step.
      await expect(paragraph).toHaveJSProperty("innerHTML", afterPaste);
    });

    test("it starts a new undo step when the caret moves within an insertion", async ({
      editor,
      paragraph,
      insertions,
    }) => {
      await placeCaret(paragraph, "end");
      await editor.pressSequentially("word");

      // The first run of typing establishes the state before the caret moves.
      await expect(insertions).toHaveText(["word"]);
      const firstEdit = await paragraph.innerHTML();

      await editor.press("ArrowLeft");
      await editor.press("l");

      // Typing inside the same marker changes "word" to "world" but starts a new history step.
      await expect(insertions).toHaveText(["world"]);
      const secondEdit = await paragraph.innerHTML();

      await editor.press(UNDO);

      // The first undo removes only the "l", restoring the earlier version of the insertion.
      await expect(paragraph).toHaveJSProperty("innerHTML", firstEdit);

      await editor.press(UNDO);

      // The second undo removes the original run of typing.
      await expect(paragraph).toHaveJSProperty("innerHTML", PARAGRAPH_TEXT);

      await editor.press(REDO);

      // The first redo restores "word" and its original metadata.
      await expect(paragraph).toHaveJSProperty("innerHTML", firstEdit);

      await editor.press(REDO);

      // Only the second redo changes "word" back to "world".
      await expect(paragraph).toHaveJSProperty("innerHTML", secondEdit);
    });

    test("it separates typing runs even when navigation returns to the same caret", async ({
      editor,
      paragraph,
      insertions,
    }) => {
      await placeCaret(paragraph, "end");
      await editor.pressSequentially("ad");
      await editor.press("ArrowLeft");
      await editor.press("b");
      await editor.press("ArrowLeft");
      await editor.press("ArrowRight");
      await editor.press("c");

      // Both edits extend the same marker, but movement between them interrupts the typing run.
      await expect(insertions).toHaveText(["abcd"]);
      const afterTyping = await paragraph.innerHTML();

      await editor.press(UNDO);

      // Only the character typed after the round trip should be undone.
      await expect(insertions).toHaveText(["abd"]);

      await editor.press("Control+Y");

      // Ctrl+Y uses the same redo stack as Ctrl/Cmd+Shift+Z.
      await expect(paragraph).toHaveJSProperty("innerHTML", afterTyping);
    });
  });

  test.describe("keyboard history behavior", () => {
    test("it lets a keydown listener cancel a keyboard undo without consuming the edit", async ({
      editor,
      paragraph,
    }) => {
      await placeCaret(paragraph, "end");
      await editor.press("x");
      const edited = await paragraph.innerHTML();

      await cancelNextKeydown(editor, "z");
      await editor.press(UNDO);

      // Canceling the shortcut's keydown leaves the edit and its caret untouched.
      await expect(paragraph).toHaveJSProperty("innerHTML", edited);
      await expectCaretAt(paragraph, `${PARAGRAPH_TEXT}x`.length);

      await editor.press(UNDO);

      // The next uncanceled undo can still revert that same edit.
      await expect(paragraph).toHaveJSProperty("innerHTML", PARAGRAPH_TEXT);
    });

    test("it does not undo a native paragraph split in a different editor", async ({
      editor,
      paragraph,
      customEditor,
    }) => {
      await placeCaret(paragraph, "para".length);
      await editor.press("Enter");
      await placeCaret(customEditor.host, "end");
      await customEditor.host.press(UNDO);

      // An empty history in the focused editor must not fall through to the document's undo stack.
      await expect(customEditor.host).toBeFocused();
      await expect(paragraph).toHaveText("para");
      await expect(editor.getByRole("paragraph").nth(1)).toHaveText("graph");
    });

    test("it shares history across authors without merging their edits", async ({
      customEditor,
    }) => {
      const { host } = customEditor;
      const original = await host.innerHTML();
      await placeCaret(host, "end");
      await host.pressSequentially("ab");
      const firstEdit = await host.innerHTML();
      await customEditor.setUser(SECOND_USER);
      await host.pressSequentially("cd");

      // Switching authors at the same caret creates distinct custom markers and history steps.
      const insertions = host.locator(markerSelector("ins", CUSTOM_ICE_CONFIG.markers));
      await expect(insertions).toHaveText(["ab", "cd"]);
      const bothEdits = await host.innerHTML();

      // Programmatic undo removes only the second author's typing.
      expect(await customEditor.undo()).toBe(true);
      await expect(host).toHaveJSProperty("innerHTML", firstEdit);

      await host.press(UNDO);

      // The shortcut reaches the first author's edit, exhausting the shared stack.
      await expect(host).toHaveJSProperty("innerHTML", original);
      expect(await customEditor.undo()).toBe(false);

      // Replaying the edits preserves each author's metadata even though user two is still active.
      expect(await customEditor.redo()).toBe(true);
      await expect(host).toHaveJSProperty("innerHTML", firstEdit);
      expect(await customEditor.redo()).toBe(true);
      await expect(host).toHaveJSProperty("innerHTML", bothEdits);
      expect(await customEditor.redo()).toBe(false);
    });
  });

  test.describe("history for native text input", () => {
    test("it handles browser history requests for a committed IME edit", async ({
      editor,
      paragraph,
      insertions,
    }) => {
      await startComposition(paragraph, ["ni", "に"]);
      await commitComposition(paragraph, "に");

      // Only the committed candidate belongs in history.
      await expect(insertions).toHaveText(["に"]);
      const committed = await paragraph.innerHTML();

      // The editor cancels native undo and returns directly to the pre-composition text.
      expect(await requestHistory(editor, "historyUndo")).toBe(true);
      await expect(paragraph).toHaveJSProperty("innerHTML", PARAGRAPH_TEXT);
      await expectCaretAt(paragraph, PARAGRAPH_TEXT.length);

      // Browser redo restores the final marker without replaying intermediate candidates.
      expect(await requestHistory(editor, "historyRedo")).toBe(true);
      await expect(paragraph).toHaveJSProperty("innerHTML", committed);
    });

    test("it restores the original word when autocorrect skips beforeinput", async ({ editor }) => {
      // Backspace at the start has no matching input event and must not capture the correction.
      await placeCaret(editor, "start");
      await editor.press("Backspace");

      const bold = editor.getByRole("strong");
      await autocorrect(bold, { from: "bold", to: "bald", beforeInput: false });

      // The correction retains the original "o" alongside its replacement "a".
      await expect(bold).toHaveText("boald text");
      const corrected = await bold.innerHTML();

      await editor.press(UNDO);

      // Undo returns to the end of the original word, not just the changed letter.
      await expect(bold).toHaveJSProperty("innerHTML", "bold text");
      await expectCaretAt(bold, "bold".length);

      await editor.press(REDO);

      // Redo restores both markers inside the original formatting.
      await expect(bold).toHaveJSProperty("innerHTML", corrected);
      await expectCaretAt(bold, "boald".length);
    });
  });

  test.describe("paragraph split history", () => {
    test("it preserves the insertion and caret across undo and redo of a paragraph split", async ({
      editor,
      paragraph,
      insertions,
    }) => {
      await placeCaret(paragraph, "end");
      await editor.pressSequentially("abc");
      await placeCaret(insertions, 1);
      const beforeSplit = await editor.innerHTML();

      await editor.press("Enter");

      // The browser splits the tracked insertion between "a" and "bc", after which the editor
      // tracks the paragraph break.
      const nextParagraph = editor.getByRole("paragraph").nth(1);
      await expect(insertions).toHaveText(["a", ""]);
      await expect(insertions.last()).toHaveAttribute("data-ice-block-tag", "p");
      await expect(nextParagraph.locator(markerSelector("ins"))).toHaveText("bc");
      const afterSplit = await editor.innerHTML();

      await editor.press(UNDO);

      // Undo rejoins the insertion and restores the caret at the split point.
      await expect(editor).toHaveJSProperty("innerHTML", beforeSplit);
      await expectCaretAt(paragraph, `${PARAGRAPH_TEXT}a`.length);

      await editor.press(REDO);

      // Redo restores both fragments and moves the caret to the start of the new paragraph.
      await expect(editor).toHaveJSProperty("innerHTML", afterSplit);
      await expectCaretAt(nextParagraph, 0);
    });

    test("it discards redo when typing after undoing a paragraph split", async ({
      editor,
      paragraph,
      insertions,
    }) => {
      const paragraphs = editor.getByRole("paragraph");
      const count = await paragraphs.count();
      await placeCaret(paragraph, "para".length);
      await editor.press("Enter");

      // A native paragraph split gives the browser an edit to undo.
      await expect(paragraphs).toHaveCount(count + 1);

      await editor.press(UNDO);

      // Undo rejoins the word and makes the split available for redo.
      await expect(paragraphs).toHaveCount(count);
      await expect(paragraph).toHaveText(PARAGRAPH_TEXT);

      await editor.press("x");

      // Typing inserts "x" at the former split point in the rejoined word.
      await expect(insertions).toHaveText(["x"]);
      await expect(paragraph).toHaveText("paraxgraph");
      const afterTyping = await paragraph.innerHTML();

      await editor.press(REDO);

      // Redo must neither recreate the paragraph break nor alter the new insertion.
      await expect(paragraphs).toHaveCount(count);
      await expect(paragraph).toHaveJSProperty("innerHTML", afterTyping);
    });
  });

  test.describe("recovery and platform shortcuts", () => {
    test("it clears history when restoring a step fails", async ({ page, customEditor }) => {
      const { host, undo, redo } = customEditor;
      await placeCaret(host, "end");
      await host.pressSequentially("abc");
      await placeCaret(host, "start");
      await host.pressSequentially("x");

      await page.evaluate(() => {
        const { removeChild } = Node.prototype;
        Node.prototype.removeChild = function () {
          Node.prototype.removeChild = removeChild;
          throw new Error("Injected restore failure");
        };
      });
      await expect(undo()).rejects.toThrow("Injected restore failure");

      // Neither stack keeps a step that no longer matches the partially restored DOM.
      expect(await undo()).toBe(false);
      expect(await redo()).toBe(false);
    });

    test("it recognises undo on non-Latin keyboard layouts", async ({ editor, paragraph }) => {
      await placeCaret(paragraph, "end");
      await editor.pressSequentially(TEXT_CONTENT);

      // A Russian layout reports the character on the physical Z key.
      await editor.dispatchEvent("keydown", {
        key: "я",
        code: "KeyZ",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });

      await expect(paragraph).toHaveJSProperty("innerHTML", PARAGRAPH_TEXT);
    });

    test("it uses Command rather than Control for undo on macOS", async ({
      page,
      editor,
      paragraph,
    }) => {
      await page.addInitScript(() => {
        Object.defineProperty(Navigator.prototype, "platform", { get: () => "MacIntel" });
      });
      await page.reload();
      await placeCaret(paragraph, "end");
      await editor.pressSequentially(TEXT_CONTENT);

      // Synthetic shortcuts reach only the editor; the host browser's own Control+Z stays out.
      const shortcut = { key: "z", code: "KeyZ", bubbles: true, cancelable: true };
      await editor.dispatchEvent("keydown", { ...shortcut, ctrlKey: true });
      await expect(paragraph).toHaveText(`${PARAGRAPH_TEXT}${TEXT_CONTENT}`);

      await editor.dispatchEvent("keydown", { ...shortcut, metaKey: true });
      await expect(paragraph).toHaveJSProperty("innerHTML", PARAGRAPH_TEXT);
    });
  });
});
