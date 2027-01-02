import { test } from "@fixtures/editor";
import { getChangeId, markerSelector } from "@helpers/changes";
import { pressRepeatedly } from "@helpers/keyboard";
import { expectCaretAt, placeCaret } from "@helpers/selection";
import { PARAGRAPH_TEXT, TEXT_CONTENT } from "@mocks";
import { expect } from "@playwright/test";
import { BLOCKS } from "@/dom/elements";

const BLOCK_TAGS = BLOCKS.split(", ");

test.describe("block boundary behavior", () => {
  test.describe("restoring deleted block boundaries", () => {
    test("rejecting a native heading join restores the original heading", async ({ page }) => {
      const tracker = await page.evaluateHandle(async () => {
        const source = "/src/InlineChangeEditor.ts";
        const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(source);
        const host = document.createElement("div");
        host.id = "heading-join";
        host.innerHTML =
          '<h1>First heading</h1>\n<h2 class="section" id="second">Second heading</h2>';
        document.body.append(host);
        return new InlineChangeEditor(host);
      });
      const host = page.locator("#heading-join");

      await placeCaret(host.getByRole("heading", { level: 2 }), "start");
      await page.keyboard.press("Backspace");

      const changes = await tracker.evaluate((editor) => editor.getChanges());
      expect(changes).toHaveLength(1);
      expect(changes[0]?.type).toBe("del");
      await tracker.evaluate((editor) => editor.rejectAll());

      await expect(host).toHaveJSProperty(
        "innerHTML",
        '<h1>First heading</h1>\n<h2 class="section" id="second">Second heading</h2>',
      );
    });

    test("it tracks and can reject deleting a list-item boundary", async ({ page }) => {
      const tracker = await page.evaluateHandle(async () => {
        const source = "/src/InlineChangeEditor.ts";
        const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(source);
        const host = document.createElement("div");
        host.id = "list-item-join";
        host.innerHTML = "<ul><li>First</li><li>Second</li></ul>";
        document.body.append(host);
        return new InlineChangeEditor(host);
      });
      const host = page.locator("#list-item-join");
      const listItems = host.getByRole("listitem");
      const first = listItems.first();
      const blockDeletion = host.locator(`${markerSelector("del")}[data-ice-block-tag="li"]`);

      await placeCaret(first, "end");
      await page.keyboard.press("Delete");

      await expect(listItems).toHaveCount(1);
      await expect(blockDeletion).toHaveCount(1);
      await expect(host).toHaveText("FirstSecond");

      await tracker.evaluate((editor) => editor.rejectAll());
      await expect(listItems).toHaveText(["First", "Second"]);
    });

    test("it tracks and can reject deleting an empty list-item boundary", async ({ page }) => {
      const tracker = await page.evaluateHandle(async () => {
        const source = "/src/InlineChangeEditor.ts";
        const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(source);
        const host = document.createElement("div");
        host.id = "empty-list-item-join";
        host.innerHTML = "<ul><li></li><li>Second</li></ul>";
        document.body.append(host);
        return new InlineChangeEditor(host);
      });
      const host = page.locator("#empty-list-item-join");
      const listItems = host.getByRole("listitem");
      const blockDeletion = host.locator(`${markerSelector("del")}[data-ice-block-tag="li"]`);

      await placeCaret(listItems.first(), "start");
      await page.keyboard.press("Delete");

      await expect(listItems).toHaveCount(1);
      await expect(blockDeletion).toHaveCount(1);

      await tracker.evaluate((editor) => editor.rejectAll());
      await expect(listItems).toHaveText(["", "Second"]);
    });

    test("rejecting a joined block strips unsafe and invalid restored attributes", async ({
      page,
    }) => {
      const result = await page.evaluate(async () => {
        const source = "/src/InlineChangeEditor.ts";
        const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(source);
        const attributes = JSON.stringify([
          ["class", "restored"],
          ["id", "safe-block"],
          ["dir", "rtl"],
          ["lang", "de"],
          ["data-note", "keep"],
          ["onfocus", "window.__xss = true"],
          ["ONCLICK", "window.__xss = true"],
          ["href", "javascript:window.__xss=true"],
          ["srcdoc", "<script>window.__xss=true</script>"],
          ["contenteditable", "false"],
          ["bad name", "1"],
          ["foo>bar", "1"],
        ]);
        const host = document.createElement("div");
        host.id = "unsafe-block-join";
        const p = document.createElement("p");
        p.append("First");
        const marker = document.createElement("del");
        marker.className = "ice-delete";
        marker.dataset.changeId = "unsafe-join";
        marker.dataset.userId = "user1";
        marker.dataset.userName = "User 1";
        marker.dataset.timestamp = "2026-01-01T00:00:00.000Z";
        marker.dataset.lastChangeTimestamp = "2026-01-01T00:00:00.000Z";
        marker.dataset.iceBlockTag = "p";
        marker.dataset.iceBlockAttributes = attributes;
        marker.dataset.iceBlockSeparator = "";
        p.append(marker, "Second");
        host.append(p);
        document.body.append(host);

        const editor = new InlineChangeEditor(host);
        const rejectedPreview = editor.getRejectedContent();
        editor.rejectAll();
        const restored = host.querySelector("#safe-block");
        return {
          rejectedPreview,
          restoredAttributes: restored
            ? Array.from(restored.attributes, ({ name, value }) => [name, value])
            : [],
          xssTriggered: "__xss" in window,
          html: host.innerHTML,
        };
      });

      expect(result.xssTriggered).toBe(false);
      expect(result.restoredAttributes).toEqual([
        ["class", "restored"],
        ["id", "safe-block"],
        ["dir", "rtl"],
        ["lang", "de"],
        ["data-note", "keep"],
      ]);
      expect(result.html).toBe(
        '<p>First</p><p class="restored" id="safe-block" dir="rtl" lang="de" data-note="keep">Second</p>',
      );
      expect(result.rejectedPreview).toBe(result.html);
    });

    for (const tag of BLOCK_TAGS) {
      test(`rejecting a range deletion restores the original <${tag}> block`, async ({ page }) => {
        const tracker = await page.evaluateHandle(async (blockTag) => {
          const source = "/src/InlineChangeEditor.ts";
          const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(
            source
          );
          const host = document.createElement("div");
          host.id = "range-delete";
          const list = blockTag === "li";
          const first = list ? "<ul><li class='first'>First</li>" : "<p class='first'>First</p>";
          const second = list
            ? "\n<li class='second' id='target'><b>Second</b></li></ul>"
            : `\n<${blockTag} class="second" id="target"><b>Second</b></${blockTag}>`;
          host.innerHTML = `${first}${second}`;
          const beforeHTML = host.innerHTML;
          document.body.append(host);
          const editor = new InlineChangeEditor(host);
          const start = host.querySelector(".first")?.firstChild;
          const end = host.querySelector(".second b")?.firstChild;
          if (!(start instanceof Text) || !(end instanceof Text)) {
            throw new Error("Expected block text nodes");
          }

          const range = document.createRange();
          range.setStart(start, 0);
          range.setEnd(end, end.length);
          const selection = document.getSelection();
          selection?.removeAllRanges();
          selection?.addRange(range);
          editor.executeCommand("deleteContent");
          return { editor, beforeHTML };
        }, tag);
        const changes = await tracker.evaluate(({ editor }) => editor.getChanges());
        expect(changes).toHaveLength(1);
        const [change] = changes;
        if (!change) {
          return;
        }
        await tracker.evaluate((state, id) => state.editor.rejectChange(id), change.id);
        const expectedHTML = await tracker.evaluate((state) => state.beforeHTML);

        await expect(page.locator("#range-delete")).toHaveJSProperty("innerHTML", expectedHTML);
      });
    }
  });

  test.describe("deletion across existing changes and blocks", () => {
    test("it keeps live word text when deleting beside an existing deletion", async ({
      page,
      editor,
      paragraph,
      deletions,
    }) => {
      await editor.evaluate((element) => {
        element.innerHTML =
          '<h6>heading</h6><p><del class="ice-delete" data-change-id="existing" data-user-id="user1" data-user-name="User 1" data-timestamp="2026-01-01T00:00:00.000Z" data-last-change-timestamp="2026-01-01T00:00:00.000Z">pa</del>ragraph</p>';
      });
      await placeCaret(paragraph, "end");
      await page.keyboard.press("ControlOrMeta+Backspace");

      await expect(editor.getByRole("heading", { level: 6 })).toHaveText("heading");
      await expect(editor.getByRole("paragraph")).toHaveCount(1);
      await expect(deletions).toHaveText("paragraph");
    });

    test("it extends line deletion past an existing deletion by a whole line", async ({
      editor,
      paragraph,
      deletions,
    }) => {
      await editor.evaluate((element) => {
        element.innerHTML =
          '<h6>heading</h6><p><del class="ice-delete" data-change-id="existing" data-user-id="user1" data-user-name="User 1" data-timestamp="2026-01-01T00:00:00.000Z" data-last-change-timestamp="2026-01-01T00:00:00.000Z">old</del>live line</p>';
      });
      await placeCaret(paragraph, "end");
      await paragraph.evaluate((element) => {
        element.dispatchEvent(
          new InputEvent("beforeinput", {
            inputType: "deleteSoftLineBackward",
            bubbles: true,
            cancelable: true,
          }),
        );
      });

      await expect(editor.getByRole("heading", { level: 6 })).toHaveText("heading");
      await expect(deletions).toHaveText("oldlive line");
    });
  });

  test.describe("tracking inserted block breaks", () => {
    test("it tracks a list-item break inserted after accepting its deletion", async ({ page }) => {
      const tracker = await page.evaluateHandle(async () => {
        const source = "/src/InlineChangeEditor.ts";
        const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(source);
        const host = document.createElement("div");
        host.id = "list-item-split";
        host.innerHTML = "<ul><li>First</li><li>Second</li></ul>";
        document.body.append(host);
        return new InlineChangeEditor(host);
      });
      const host = page.locator("#list-item-split");
      const listItems = host.getByRole("listitem");
      const first = listItems.first();

      await placeCaret(first, "end");
      await page.keyboard.press("Delete");
      await tracker.evaluate((editor) => editor.acceptAll());
      await expect(listItems).toHaveText(["FirstSecond"]);

      await placeCaret(first, "First".length);
      await page.keyboard.press("Enter");

      // The new break is an empty insertion at the end of the first item, like a deleted break.
      const blockBreak = first.locator(`${markerSelector("ins")}[data-ice-block-tag="li"]`);
      await expect(listItems).toHaveText(["First", "Second"]);
      await expect(blockBreak).toHaveCount(1);
      await expect(blockBreak).toHaveAttribute("aria-label", /^Insertion: block break/);
      const changes = await tracker.evaluate((editor) => editor.getChanges());
      expect(changes).toMatchObject([{ type: "ins", text: "" }]);

      await tracker.evaluate((editor) => editor.rejectAll());

      // Rejecting the break joins the items again.
      await expect(host).toHaveJSProperty("innerHTML", "<ul><li>FirstSecond</li></ul>");
    });

    test("leaving a list drops the break of the item it removes", async ({ editor }) => {
      const list = editor.getByRole("list").first();
      const items = list.getByRole("listitem");
      const count = await items.count();
      const blockBreaks = list.locator(`${markerSelector("ins")}[data-ice-block-tag="li"]`);
      await placeCaret(items.last(), "end");
      await editor.press("Enter");
      await expect(items).toHaveCount(count + 1);
      await expect(blockBreaks).toHaveCount(1);

      await editor.press("Enter");

      // The empty item becomes a block after the list, which is untracked like list structure.
      await expect(items).toHaveCount(count);
      await expect(blockBreaks).toHaveCount(0);
    });

    test("accepting an inserted block break keeps the blocks split", async ({
      page,
      editor,
      paragraph,
    }) => {
      await placeCaret(paragraph, "para".length);
      await editor.press("Enter");
      await expect(
        paragraph.locator(`${markerSelector("ins")}[data-ice-block-tag="p"]`),
      ).toHaveCount(1);

      await page.locator("#accept-all-changes").click();

      await expect(editor.getByRole("paragraph").nth(1)).toHaveText("graph");
      await expect(paragraph).toHaveJSProperty("innerHTML", "para");
    });

    test("deleting your own inserted block break removes it without a deletion", async ({
      editor,
      paragraph,
      insertions,
      deletions,
    }) => {
      const paragraphs = editor.getByRole("paragraph");
      const count = await paragraphs.count();
      await placeCaret(paragraph, "para".length);
      await editor.press("Enter");
      await expect(paragraphs).toHaveCount(count + 1);

      await editor.press("Backspace");

      // The pending break is cancelled, leaving the original paragraph untouched.
      await expect(paragraphs).toHaveCount(count);
      await expect(paragraph).toHaveJSProperty("innerHTML", PARAGRAPH_TEXT);
      await expect(insertions).toHaveCount(0);
      await expect(deletions).toHaveCount(0);
      await expectCaretAt(paragraph, "para".length);
    });

    test("rejecting a block break another author joined leaves later blocks apart", async ({
      page,
    }) => {
      const tracker = await page.evaluateHandle(async () => {
        const source = "/src/InlineChangeEditor.ts";
        const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(source);
        const host = document.createElement("div");
        host.id = "joined-split";
        host.innerHTML = "<p>FirstSecond</p><p>Third</p>";
        document.body.append(host);
        return new InlineChangeEditor(host);
      });
      const host = page.locator("#joined-split");
      const paragraphs = host.getByRole("paragraph");
      await placeCaret(paragraphs.first(), "First".length);
      await page.keyboard.press("Enter");
      await expect(paragraphs).toHaveText(["First", "Second", "Third"]);

      await tracker.evaluate((editor) => editor.setUser({ id: "reviewer", name: "Reviewer" }));
      await placeCaret(paragraphs.nth(1), "start");
      await page.keyboard.press("Backspace");

      // Another author's break is marked deleted rather than cancelled.
      await expect(host.locator(`${markerSelector("del")}[data-ice-block-tag="p"]`)).toHaveCount(1);

      await tracker.evaluate((editor) => {
        const deletion = editor.getChanges().find(({ type }) => type === "del");
        editor.acceptChange(deletion?.id ?? "");
        editor.rejectAll();
      });

      // The accepted join removed the break, so rejecting its insertion joins nothing else.
      await expect(paragraphs).toHaveText(["FirstSecond", "Third"]);
    });
  });

  test.describe("insertion and selection at block boundaries", () => {
    test("it splits an insertion at a block boundary", async ({
      editor,
      paragraph,
      insertions,
    }) => {
      await placeCaret(paragraph, "end");
      await editor.pressSequentially(TEXT_CONTENT);

      // Before the split, all the typed text belongs to one change.
      await expect(insertions).toHaveText(TEXT_CONTENT);
      const changeId = await getChangeId(insertions);

      await placeCaret(insertions, "dyna".length);
      await editor.press("Enter");

      // Enter moves the suffix into a new paragraph without moving the original paragraph text.
      const nextParagraph = editor.getByRole("paragraph").nth(1);
      const nextInsertion = nextParagraph.locator(markerSelector("ins"));
      await expect(paragraph).toHaveText(`${PARAGRAPH_TEXT}dyna`);
      await expect(nextParagraph).toHaveText("mic text");

      // Both fragments keep the original change ID, with the caret before the second fragment. The
      // break itself is a separate, empty insertion at the end of the first paragraph.
      const blockBreak = paragraph.locator(`${markerSelector("ins")}[data-ice-block-tag="p"]`);
      await expect(insertions).toHaveText(["dyna", ""]);
      await expect(nextInsertion).toHaveText("mic text");
      await expect(insertions.first()).toHaveAttribute("data-change-id", changeId);
      await expect(nextInsertion).toHaveAttribute("data-change-id", changeId);
      await expect(blockBreak).not.toHaveAttribute("data-change-id", changeId);
      await expectCaretAt(nextParagraph, 0);
    });

    test("it merges a block boundary when a deletion surpasses it", async ({
      page,
      editor,
      paragraph,
    }) => {
      const paragraphs = editor.getByRole("paragraph");
      const paragraphCount = await paragraphs.count();

      await placeCaret(editor.getByRole("strong"), "start");
      await pressRepeatedly(page, "Backspace", 4);
      const textDeletion = editor.locator(`${markerSelector("del")}:not([data-ice-block-tag])`);
      const blockDeletion = editor.locator(`${markerSelector("del")}[data-ice-block-tag="p"]`);

      // The first Backspace joins the paragraphs without stripping the bold formatting.
      await expect(paragraphs).toHaveCount(paragraphCount - 1);
      await expect(paragraph).toHaveText(`${PARAGRAPH_TEXT}bold text`);
      await expect(paragraph.getByRole("strong")).toHaveText("bold text");

      // The remaining three presses delete backwards from the join, not into the bold text.
      await expect(textDeletion).toHaveText("aph");
      await expect(blockDeletion).toHaveCount(1);
      await expectCaretAt(paragraph, "paragr".length);
    });

    test("it keeps inline formatting when a selection spans two paragraphs", async ({
      page,
      paragraph,
      deletions,
    }) => {
      await placeCaret(paragraph, "para".length);
      await pressRepeatedly(page, "Shift+ArrowRight", "graph\nbold".length);
      await page.keyboard.press("Backspace");

      // The deleted break is a marker too, so rejecting this edit can restore the paragraphs.
      await expect(paragraph).toHaveText("paragraphbold text");
      await expect(deletions).toHaveText(["graph", "", "bold"]);
      await expect(deletions.nth(1)).toHaveAttribute("data-ice-block-tag", "p");
      await expect(paragraph.getByRole("strong").locator(markerSelector("del"))).toHaveText("bold");
    });
  });
});
