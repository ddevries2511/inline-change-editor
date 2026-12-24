import { test } from "@fixtures/editor";
import { markerSelector, textWithout } from "@helpers/changes";
import { copyToClipboard, sanitizePaste } from "@helpers/clipboard";
import { placeCaret, selectNode } from "@helpers/selection";
import { SECOND_USER } from "@mocks";
import { expect } from "@playwright/test";
import { DELETION_FILTER, INSERTION_FILTER } from "@/changes/markerStyles";

const IMAGE_ALT = "Vite logo";

test.describe("media and table behavior", () => {
  test.describe("empty structural shell cleanup", () => {
    test("it removes empty structural shells after accepting their deletion", async ({ page }) => {
      const tracker = await page.evaluateHandle(async () => {
        const source = "/src/InlineChangeEditor.ts";
        const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(source);
        const host = document.createElement("div");
        host.id = "structural-shells";
        host.innerHTML = `<figure><picture><source srcset="/favicon.svg"><del class="ice-delete" data-change-id="1"><img src="/favicon.svg" alt="logo"></del></picture><figcaption><del class="ice-delete" data-change-id="2">Caption</del></figcaption></figure><details><summary><del class="ice-delete" data-change-id="3">Summary</del></summary><del class="ice-delete" data-change-id="4">Body</del></details><dl><dt><del class="ice-delete" data-change-id="5">Term</del></dt><dd><del class="ice-delete" data-change-id="6">Description</del></dd></dl><ul><li><del class="ice-delete" data-change-id="7">List item</del></li></ul><blockquote><del class="ice-delete" data-change-id="8">Quote</del></blockquote><pre><del class="ice-delete" data-change-id="9">Preformatted</del></pre><section><p><del class="ice-delete" data-change-id="10">Section</del></p></section><figure id="untouched"></figure>`;
        document.body.append(host);
        return new InlineChangeEditor(host);
      });
      const host = page.locator("#structural-shells");

      expect(
        await tracker.evaluate((editor) => editor.getOption("changes").cleanupEmptyShells),
      ).toBe(true);
      await tracker.evaluate((editor) => editor.acceptAll());

      await expect(
        host.locator(
          "figure:not(#untouched), picture, figcaption, details, summary, dl, dt, dd, ul, li, blockquote, pre, section",
        ),
      ).toHaveCount(0);
      await expect(host.locator("#untouched")).toHaveCount(1);
    });

    test("it keeps empty structural shells when cleanup is disabled", async ({ page }) => {
      const tracker = await page.evaluateHandle(async () => {
        const source = "/src/InlineChangeEditor.ts";
        const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(source);
        const host = document.createElement("div");
        host.id = "preserved-shells";
        host.innerHTML = `<figure><figcaption><del class="ice-delete" data-change-id="1">Caption</del></figcaption></figure><details><summary><del class="ice-delete" data-change-id="2">Summary</del></summary></details>`;
        document.body.append(host);
        return new InlineChangeEditor(host, { changes: { cleanupEmptyShells: false } });
      });
      const host = page.locator("#preserved-shells");

      expect(
        await tracker.evaluate((editor) => editor.getOption("changes").cleanupEmptyShells),
      ).toBe(false);
      await tracker.evaluate((editor) => editor.acceptAll());

      await expect(host.locator("figure, figcaption, details, summary")).toHaveCount(4);
      await expect(host).toHaveText("");
    });

    test("the demo checkbox controls cleanup during change resolution", async ({
      page,
      editor,
    }) => {
      const figure = editor.locator("figure");
      const cleanup = page.getByLabel("Clean up empty shells");

      await expect(cleanup).toBeChecked();
      await selectNode(figure);
      await editor.press("Backspace");
      await cleanup.uncheck();
      await page.getByRole("button", { name: "Accept all changes" }).click();

      await expect(figure).toHaveCount(1);
      await expect(figure).toHaveText("");
    });
  });

  test.describe("media markers and styling", () => {
    test("it wraps a media element in an insertion", async ({ page, paragraph, insertions }) => {
      await copyToClipboard(page, `<img src="/favicon.svg" alt="${IMAGE_ALT}" />`);
      await placeCaret(paragraph, "end");
      await page.keyboard.press("ControlOrMeta+V");

      // Pasting an image wraps it once, without leaving an untracked copy in the paragraph.
      await expect(insertions).toHaveCount(1);
      await expect(insertions.getByAltText(IMAGE_ALT, { exact: true })).toHaveCount(1);
      await expect(insertions.getByAltText(IMAGE_ALT, { exact: true })).toHaveCSS(
        "filter",
        INSERTION_FILTER,
      );
      await expect(paragraph.getByRole("img")).toHaveCount(1);
    });

    test("it wraps a media element in a deletion", async ({ editor }) => {
      const image = editor.getByAltText(IMAGE_ALT, { exact: true });

      await selectNode(image);
      await editor.press("Backspace");

      // Backspace retains the selected image inside the deletion instead of removing or copying it.
      const deletions = editor.locator(markerSelector("del"));
      await expect(deletions).toHaveCount(1);
      await expect(deletions.getByAltText(IMAGE_ALT, { exact: true })).toHaveCount(1);
      await expect(image).toHaveCSS("filter", DELETION_FILTER);
      await expect(image).toHaveCount(1);
    });

    test("it gives deleted insertions the deletion filter and allows CSS overrides", async ({
      page,
      customEditor,
    }) => {
      const { host } = customEditor;
      await copyToClipboard(page, `<img src="/favicon.svg" alt="${IMAGE_ALT}" />`);
      await placeCaret(host, "end");
      await host.press("ControlOrMeta+V");
      const image = host.getByAltText(IMAGE_ALT, { exact: true });
      await expect(image).toHaveCSS("filter", INSERTION_FILTER);

      await customEditor.setUser(SECOND_USER);
      await selectNode(image);
      await host.press("Backspace");
      await expect(image).toHaveCSS("filter", DELETION_FILTER);

      await page.addStyleTag({ content: "#custom-editor img { filter: none; }" });
      await expect(image).toHaveCSS("filter", "none");
    });
  });

  test.describe("table editing and paste behavior", () => {
    test("it pastes a table as text instead of inserting table markup", async ({
      page,
      paragraph,
      insertions,
    }) => {
      const errors: Error[] = [];
      page.on("pageerror", (error) => errors.push(error));
      await copyToClipboard(page, "<table><tbody><tr><td>table cell</td></tr></tbody></table>");
      await placeCaret(paragraph, "end");
      await page.keyboard.press("ControlOrMeta+V");

      // Table structure can't be tracked inside a paragraph, so only the cell text is inserted.
      await expect(insertions).toHaveText(["table cell"]);
      await expect(paragraph.getByRole("table")).toHaveCount(0);
      expect(errors).toEqual([]);
    });

    test("it flattens pasted table rows into lines of tab-separated cells", async ({ page }) => {
      const { html } = await sanitizePaste(
        page,
        `<table>
        <caption>Totals</caption>
        <thead><tr><th><b>Name</b></th><th>Amount</th></tr></thead>
        <tbody>
          <tr><td>a</td><td>1</td></tr>
        </tbody>
      </table>`,
      );

      // Indentation between table parts is markup, not content.
      expect(html).toBe("Totals<br><b>Name</b>\tAmount<br>a\t1");
    });

    test("it marks deleted table contents without changing the table structure", async ({
      page,
      editor,
    }) => {
      const errors: Error[] = [];
      page.on("pageerror", (error) => errors.push(error));
      const table = editor.getByRole("table");
      const deletions = table.locator(markerSelector("del"));
      const content = await editor.innerHTML();
      const text = await table.textContent();

      await selectNode(table);
      await editor.press("Backspace");

      // The caption, 3 headers and 12 cells each wrap their text in parts of a single deletion.
      await expect(deletions).toHaveCount(16);
      await expect(table).toHaveJSProperty("textContent", text);
      const changeIds = await deletions.evaluateAll((markers) =>
        markers.map((marker) => marker.getAttribute("data-change-id")),
      );
      expect(new Set(changeIds).size).toBe(1);
      // No marker sits between rows or cells, where it would be invalid table markup.
      await expect(
        table.locator(`:is(table, thead, tbody, tfoot, tr) > ${markerSelector("del")}`),
      ).toHaveCount(0);
      // Deleted source indentation still collapses; only insertions preserve whitespace.
      await expect(table.locator("caption")).toHaveJSProperty("innerText", "Table Caption");
      expect(errors).toEqual([]);

      await editor.press("ControlOrMeta+Z");
      await expect(editor).toHaveJSProperty("innerHTML", content);
    });

    test("it keeps the caret in place when deleting across the edge of a table cell", async ({
      page,
      editor,
    }) => {
      const table = editor.getByRole("table");
      const cell = table.getByRole("cell").nth(1);
      const columnHeader = table.getByRole("columnheader").first();
      const caption = table.locator("caption");
      const imageParagraph = editor.getByRole("paragraph").filter({ has: page.getByRole("img") });

      // Browsers never join table cells, so neither deletion may move into a neighbouring cell.
      await placeCaret(cell, 0);
      await editor.press("Backspace");
      await page.keyboard.type("A");
      await placeCaret(caption, 0);
      await editor.press("Backspace");
      await page.keyboard.type("B");
      await placeCaret(columnHeader, 0);
      await editor.press("Backspace");
      await page.keyboard.type("C");
      await placeCaret(imageParagraph, "end");
      await editor.press("Delete");
      await page.keyboard.type("D");

      // Typing before the caption's source indentation still drops it as an invisible deletion.
      await expect(editor.locator(markerSelector("del")).filter({ hasText: /\S/ })).toHaveCount(0);
      await expect(cell.locator(markerSelector("ins"))).toHaveText(["A"]);
      await expect(caption.locator(markerSelector("ins"))).toHaveText(["B"]);
      await expect(columnHeader.locator(markerSelector("ins"))).toHaveText(["C"]);
      await expect(imageParagraph.locator(markerSelector("ins"))).toHaveText(["D"]);
    });

    test("it replaces the entire content, including a table, with typed text", async ({
      page,
      editor,
    }) => {
      const errors: Error[] = [];
      page.on("pageerror", (error) => errors.push(error));

      await editor.press("ControlOrMeta+A");
      await page.keyboard.type("x");

      // Everything else is deleted, and the caret stays in the first heading rather than
      // moving to indentation before it.
      expect((await textWithout(editor, "del")).replace(/\s+/g, "")).toBe("x");
      await expect(
        editor.getByRole("heading", { level: 1 }).locator(markerSelector("ins")),
      ).toHaveText(["x"]);
      // Indentation between blocks and table parts is never wrapped in a deletion.
      const blankDeletions = await editor
        .locator(markerSelector("del"))
        .evaluateAll(
          (markers) =>
            markers.filter((marker) => !marker.textContent?.trim() && !marker.children.length)
              .length,
        );
      expect(blankDeletions).toBe(0);
      expect(errors).toEqual([]);
    });
  });
});
