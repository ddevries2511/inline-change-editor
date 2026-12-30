import { test } from "@fixtures/editor";
import { markerSelector } from "@helpers/changes";
import {
  copyToClipboard,
  readClipboard,
  readClipboardText,
  sanitizePaste,
} from "@helpers/clipboard";
import { pressRepeatedly } from "@helpers/keyboard";
import { dragSelectionToEnd, placeCaret } from "@helpers/selection";
import { PARAGRAPH_TEXT, TEXT_CONTENT } from "@mocks";
import { expect } from "@playwright/test";

test.describe("clipboard behavior", () => {
  test.describe("pasting and sanitizing content", () => {
    test("it wraps pasted content in an insertion", async ({ page, paragraph, insertions }) => {
      await copyToClipboard(page, TEXT_CONTENT);
      await placeCaret(paragraph, "end");
      await page.keyboard.press("ControlOrMeta+V");

      // Only the pasted text belongs to the new insertion, not the original paragraph.
      await expect(insertions).toHaveText([TEXT_CONTENT]);
      await expect(paragraph).toHaveText(`${PARAGRAPH_TEXT}${TEXT_CONTENT}`);
    });

    test("it preserves line breaks and formatting in a rich paste", async ({
      page,
      paragraph,
      insertions,
    }) => {
      await copyToClipboard(page, "<p><strong>one</strong></p><p><em>two</em></p>");
      await placeCaret(paragraph, "end");
      await page.keyboard.press("ControlOrMeta+V");

      // Both pasted paragraphs keep their inline formatting and a visible break between the words.
      await expect(insertions.getByRole("strong")).toHaveText("one");
      await expect(insertions.getByRole("emphasis")).toHaveText("two");
      await expect(insertions).toHaveText("one two", { useInnerText: true });
    });

    test("it drops source indentation between rich-paste blocks", async ({ page }) => {
      const content = await page.evaluate(async () => {
        const source = "/src/clipboard/paste.ts";
        const { createPasteContent } = await import(source);
        const dataTransfer = new DataTransfer();
        dataTransfer.setData("text/html", "<p>one</p>\n      <p>two</p>");
        dataTransfer.setData("text/plain", "one\ntwo");
        const container = document.createElement("div");
        container.append(createPasteContent(document, dataTransfer));
        const preformattedData = new DataTransfer();
        preformattedData.setData("text/html", "<pre><code>  first\n    second</code></pre>");
        preformattedData.setData("text/plain", "  first\n    second");
        const preformatted = document.createElement("div");
        preformatted.append(createPasteContent(document, preformattedData));
        return {
          blocks: container.innerHTML,
          preformatted: preformatted.textContent,
        };
      });

      expect(content.blocks).toBe("one<br>two");
      expect(content.preformatted).toBe("  first\n    second");
    });

    test("it keeps no-break spaces while collapsing source whitespace in a rich paste", async ({
      page,
    }) => {
      const { text } = await sanitizePaste(page, "<b>10&nbsp;km</b>\n    a&nbsp;&nbsp;b\u202f!");

      // HTML collapses only ASCII whitespace, so no-break and narrow no-break spaces remain.
      expect(text).toBe("10\u00a0km a\u00a0\u00a0b\u202f!");
    });

    test("it preserves semantic text and definition-list markup on a rich paste", async ({
      page,
    }) => {
      const { html } = await sanitizePaste(
        page,
        `<dl><dt><b>Term</b></dt><dd><kbd>Key</kbd></dd></dl><details><summary>More</summary><data value="123">Value</data></details><address><time datetime="2024-06-01">June 1</time></address>`,
      );

      expect(html).toBe(
        `<b>Term</b><br><kbd>Key</kbd><br>More<data value="123">Value</data><br><time datetime="2024-06-01">June 1</time>`,
      );
    });

    test("it omits document titles and form controls from a rich paste", async ({ page }) => {
      const { html } = await sanitizePaste(
        page,
        `<title>Title</title><b>body</b><noscript>fallback</noscript><form><button>Submit</button><textarea>notes</textarea><select><option>A</option></select></form>`,
      );

      expect(html).toBe("<b>body</b>");
    });

    test("it copies URL and media attributes only onto supported inline tags", async ({ page }) => {
      const { html } = await sanitizePaste(
        page,
        `<b src="/pixel.svg">bold</b><q src="/pixel.svg" cite="https://example.com">quote</q><a src="/pixel.svg" href="https://example.com">link</a><picture><source srcset="/favicon.svg 1x, /favicon.svg 2x" type="image/svg+xml"><source srcset="javascript:alert(1)" type="image/svg+xml"><img src="/favicon.svg" alt="logo"></picture>`,
      );

      expect(html).toBe(
        `<b>bold</b><q cite="https://example.com">quote</q><a href="https://example.com">link</a><source srcset="/favicon.svg 1x, /favicon.svg 2x" type="image/svg+xml"><source type="image/svg+xml"><img src="/favicon.svg" alt="logo">`,
      );
    });

    test("it skips HTML sanitization for plain-text and empty pastes", async ({ page }) => {
      const result = await page.evaluate(async () => {
        const source = "/src/clipboard/paste.ts";
        const { createPasteContent } = await import(source);
        const inert = document.implementation.createHTMLDocument();
        const plainTransfer = new DataTransfer();
        plainTransfer.setData("text/plain", "line 1\nline 2");
        const container = inert.createElement("div");
        container.append(createPasteContent(inert, plainTransfer));
        const empty = createPasteContent(inert, new DataTransfer());
        return {
          plainHtml: container.innerHTML,
          emptyChildCount: empty.childNodes.length,
        };
      });

      expect(result.plainHtml).toBe("line 1<br>line 2");
      expect(result.emptyChildCount).toBe(0);
    });

    test("it initializes, pastes HTML, and rejects joined blocks under Trusted Types CSP", async ({
      page,
    }) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));

      await page.route("**/__trusted-types-check__", (route) =>
        route.fulfill({
          contentType: "text/html; charset=utf-8",
          headers: {
            "Content-Security-Policy":
              "require-trusted-types-for 'script'; trusted-types dompurify;",
          },
          body: '<!doctype html><html lang="en"><body><div id="host"></div></body></html>',
        }),
      );
      await page.goto("/__trusted-types-check__");

      const result = await page.evaluate(async () => {
        const source = "/src/InlineChangeEditor.ts";
        const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(source);
        const host = document.getElementById("host");
        if (!host) {
          throw new Error("Expected host element");
        }
        host.textContent = "start";
        const editor = new InlineChangeEditor(host);
        const range = document.createRange();
        range.setStart(host.firstChild!, 5);
        range.collapse(true);
        const transfer = new DataTransfer();
        transfer.setData(
          "text/html",
          '<p><b>safe</b><img src="/favicon.svg" alt="logo" onerror="alert(1)"></p>',
        );
        transfer.setData("text/plain", "safe");
        const pasted = editor.executeCommand("insertFromPaste", { dataTransfer: transfer, range });
        const insertedHtml = host.querySelector("ins")?.innerHTML ?? "";
        const joinMarker = document.createElement("del");
        joinMarker.className = "ice-delete";
        joinMarker.dataset.changeId = "tt-join";
        joinMarker.dataset.userId = "user1";
        joinMarker.dataset.userName = "User 1";
        joinMarker.dataset.timestamp = "2026-01-01T00:00:00.000Z";
        joinMarker.dataset.lastChangeTimestamp = "2026-01-01T00:00:00.000Z";
        joinMarker.dataset.iceBlockTag = "p";
        joinMarker.dataset.iceBlockAttributes = JSON.stringify([
          ["class", "restored"],
          ["onclick", "alert(1)"],
        ]);
        joinMarker.dataset.iceBlockSeparator = "";
        const paragraph = document.createElement("p");
        paragraph.append("First", joinMarker, "Second");
        host.append(paragraph);
        const rejectedPreview = editor.getRejectedContent();
        editor.rejectChange("tt-join");
        editor.destroy();
        return { pasted, insertedHtml, rejectedPreview, finalHtml: host.innerHTML };
      });

      expect(errors).toEqual([]);
      expect(result.pasted).toBe(true);
      expect(result.insertedHtml).toBe('<b>safe</b><img src="/favicon.svg" alt="logo">');
      expect(result.rejectedPreview).toContain('<p class="restored">Second</p>');
      expect(result.rejectedPreview).not.toContain("onclick");
      expect(result.finalHtml).toContain('<p class="restored">Second</p>');
      expect(result.finalHtml).not.toContain("onclick");
    });

    test("it strips executable attributes and unsafe URLs from rich paste", async ({
      paragraph,
      insertions,
    }) => {
      await placeCaret(paragraph, "end");
      const canceled = await paragraph.evaluate((element) => {
        const transfer = new DataTransfer();
        transfer.setData(
          "text/html",
          '<a href="javascript:alert(1)" onclick="alert(2)">link</a><a href="java&#x09;script:alert(3)">obfuscated</a><img src="javascript:alert(4)" onerror="alert(5)" alt="unsafe"><b onclick="alert(6)">bold</b><script>alert(7)</script>',
        );
        transfer.setData("text/plain", "link unsafe bold");
        const event = new InputEvent("beforeinput", {
          inputType: "insertFromPaste",
          bubbles: true,
          cancelable: true,
        });
        Object.defineProperty(event, "dataTransfer", { value: transfer });
        return !element.dispatchEvent(event);
      });

      expect(canceled).toBe(true);
      const links = insertions.locator("a");
      const link = links.first();
      const obfuscatedLink = links.nth(1);
      const image = insertions.getByRole("img");
      const bold = insertions.locator("b");

      await expect(links).toHaveCount(2);
      await expect(link).toHaveText("link");
      await expect(link).not.toHaveAttribute("href");
      await expect(link).not.toHaveAttribute("onclick");
      await expect(obfuscatedLink).toHaveText("obfuscated");
      await expect(obfuscatedLink).not.toHaveAttribute("href");
      await expect(obfuscatedLink).not.toHaveAttribute("onclick");
      await expect(image).toHaveAttribute("alt", "unsafe");
      await expect(image).not.toHaveAttribute("src");
      await expect(image).not.toHaveAttribute("onerror");
      await expect(bold).not.toHaveAttribute("onclick");
      await expect(insertions.locator("script")).toHaveCount(0);
    });
  });

  test.describe("copying and cutting", () => {
    test("it wraps cut content in a deletion", async ({ page, paragraph, deletions }) => {
      await placeCaret(paragraph, "para".length);
      await page.keyboard.press("Shift+End");
      await page.keyboard.press("ControlOrMeta+X");

      // Cutting the suffix keeps the original text in the editor as a tracked deletion.
      await expect(deletions).toHaveText(["graph"]);
      await expect(paragraph).toHaveText(PARAGRAPH_TEXT);

      // Tracking the deletion must not interfere with the browser's clipboard write.
      expect(await readClipboardText(page)).toBe("graph");
    });

    test("it copies the current text without deleted content or change markers", async ({
      page,
      editor,
      paragraph,
    }) => {
      await placeCaret(paragraph, "pa".length);
      await pressRepeatedly(page, "Backspace", 2);
      await placeCaret(paragraph, "end");
      await editor.pressSequentially(" a  b");
      await paragraph.selectText();
      await page.keyboard.press("ControlOrMeta+C");

      // Pasting the copy must not restore "pa", and typed spaces survive outside the editor.
      const { html, text } = await readClipboard(page);
      expect(text).toBe("ragraph a  b");
      expect(html).toContain("ragraph");
      expect(html).not.toMatch(/<(del|ins)\b|data-|ice-/);
    });

    test("it cuts the current text and tracks the removal", async ({
      page,
      editor,
      paragraph,
      insertions,
      deletions,
    }) => {
      await placeCaret(paragraph, "pa".length);
      await pressRepeatedly(page, "Backspace", 2);
      await placeCaret(paragraph, "end");
      await editor.pressSequentially("xy");
      await paragraph.selectText();
      await page.keyboard.press("ControlOrMeta+X");

      // The own insertion is removed and the rest joins the existing deletion.
      await expect(insertions).toHaveCount(0);
      await expect(deletions).toHaveText(["paragraph"]);

      await editor.press("ControlOrMeta+Z");
      await expect(deletions).toHaveText(["pa"]);
      await expect(insertions).toHaveText(["xy"]);
      expect((await readClipboard(page)).text).toBe("ragraphxy");
    });
  });

  test.describe("merging and moving changed content", () => {
    test("it merges pasted content within an insertion in a single insertion", async ({
      page,
      editor,
      paragraph,
      insertions,
    }) => {
      await placeCaret(paragraph, "end");
      await editor.pressSequentially(TEXT_CONTENT);

      // The typed phrase is already tracked before pasting into it.
      await expect(insertions).toHaveText(TEXT_CONTENT);

      await copyToClipboard(page, "con");
      await placeCaret(insertions, "dynamic ".length);
      await editor.press("ControlOrMeta+V");

      // Pasting "con" before "text" extends the existing insertion instead of nesting another.
      await expect(insertions).toHaveText(["dynamic context"]);
      await expect(insertions.locator(markerSelector("ins"))).toHaveCount(0);
    });

    test("it merges cut content within a deletion in a single deletion", async ({
      page,
      paragraph,
      deletions,
    }) => {
      await placeCaret(paragraph, "end");
      await pressRepeatedly(page, "Backspace", 3);

      // The upcoming cut overlaps a suffix that is already marked as deleted.
      await expect(deletions).toHaveText("aph");

      await placeCaret(paragraph, "pa".length);
      await page.keyboard.press("Shift+End");
      await page.keyboard.press("ControlOrMeta+X");

      // Cutting the overlapping selection extends the deletion without duplicating its suffix.
      await expect(deletions).toHaveText(["ragraph"]);
      await expect(deletions.locator(markerSelector("del"))).toHaveCount(0);
      await expect(paragraph).toHaveText(PARAGRAPH_TEXT);
    });

    test("it tracks and sanitizes content moved by drag and drop", async ({
      paragraph,
      insertions,
      deletions,
    }) => {
      await paragraph.evaluate((element) => {
        element.textContent = "alpha beta gamma";
        const text = element.firstChild;
        if (!text) {
          throw new Error("Expected paragraph text");
        }
        window.getSelection()?.setBaseAndExtent(text, "alpha ".length, text, "alpha beta".length);
      });

      await dragSelectionToEnd(paragraph);

      // A move keeps the source as a deletion and inserts the copy, without the drag's inline styles.
      await expect(deletions).toHaveText(["beta"]);
      await expect(insertions).toHaveText(["beta"]);
      await expect(paragraph).toHaveText("alpha beta gammabeta");
      await expect(paragraph.locator("[style]")).toHaveCount(0);
    });

    test("it sanitizes an external drop before inserting it", async ({ page }) => {
      const result = await page.evaluate(async () => {
        const source = "/src/InlineChangeEditor.ts";
        const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(source);
        const host = document.createElement("div");
        host.textContent = "ab";
        document.body.append(host);
        new InlineChangeEditor(host);
        const range = document.createRange();
        range.setStart(host.firstChild!, 1);
        range.collapse(true);
        document.getSelection()?.removeAllRanges();
        document.getSelection()?.addRange(range);
        const transfer = new DataTransfer();
        transfer.setData(
          "text/html",
          '<img src="javascript:alert(1)" onerror="alert(1)"><b>bold</b>',
        );
        transfer.setData("text/plain", "plain");
        const beforeInput = new InputEvent("beforeinput", {
          inputType: "insertFromDrop",
          bubbles: true,
          cancelable: true,
        });
        Object.defineProperty(beforeInput, "dataTransfer", { value: transfer });
        host.dispatchEvent(beforeInput);
        return host.innerHTML;
      });

      expect(result).toContain("<b>bold</b>");
      expect(result).not.toContain("javascript:");
      expect(result).not.toContain("onerror");
    });
  });
});
