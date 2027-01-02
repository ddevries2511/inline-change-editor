import { test } from "@fixtures/editor";
import {
  DELETION_BACKGROUND,
  INSERTION_BACKGROUND,
  markerSelector,
  TRANSPARENT_BACKGROUND,
} from "@helpers/changes";
import { pressRepeatedly } from "@helpers/keyboard";
import { commitComposition, setInitialText, startComposition } from "@helpers/nativeInput";
import { placeCaret, selectNode } from "@helpers/selection";
import { CUSTOM_ICE_CONFIG } from "@mocks";
import { expect } from "@playwright/test";
import {
  CHANGE_TYPE_ATTRIBUTE,
  getDefaultUserStyleIndex,
  HIDE_CHANGES_ATTRIBUTE,
  USER_STYLE_ATTRIBUTE,
} from "@/changes/markerStyles";

const INSERTION = markerSelector("ins", CUSTOM_ICE_CONFIG.markers);
const DELETION = markerSelector("del", CUSTOM_ICE_CONFIG.markers);

test.describe("change visibility", () => {
  test.describe("visibility of deleted content", () => {
    test("it hides the containers of fully deleted content, not just their text", async ({
      customEditor,
    }) => {
      const { host, setShowChanges } = customEditor;
      await host.evaluate((element) => {
        element.innerHTML = `
        <ol><li>first</li><li>second <b>item</b></li><li>third</li></ol>
        <ul><li>bullet</li></ul>
        <p>keep <q><em>quote</em></q></p>`;
      });
      const lists = host.getByRole("list");
      const orderedList = lists.first();
      const listItems = orderedList.getByRole("listitem");
      const item = orderedList.locator("li").nth(1);
      const list = lists.nth(1);
      const quote = host.locator("q");
      const paragraphs = host.getByRole("paragraph");
      for (const target of [item, list, quote]) {
        await selectNode(target);
        await host.press("Delete");
      }
      const markup = await host.innerHTML();
      await setShowChanges(false);

      await expect(item).toBeHidden();
      await expect(listItems).toHaveText(["first", "third"]);
      await expect(list).toBeHidden();
      await expect(quote).toBeHidden();
      await expect(paragraphs).toHaveJSProperty("innerText", "keep");
      await expect(host).toHaveJSProperty("innerHTML", markup);

      await setShowChanges(true);
      await expect(item).toBeVisible();
      await expect(list).toBeVisible();
      await expect(quote).toBeVisible();
    });

    test("it skips markers inside widgets and other deletions without missing later changes", async ({
      customEditor,
    }) => {
      const { host, setShowChanges } = customEditor;
      await host.evaluate((element, className) => {
        const deleted = `<span class="${className}" data-change-id="1">old</span>`;
        element.innerHTML = `
        <p><span contenteditable="false">widget${deleted}</span></p>
        <q><span class="${className}" data-change-id="2">${deleted}</span></q>
        <q>${deleted}</q>`;
      }, CUSTOM_ICE_CONFIG.markers.classes.del);
      await setShowChanges(false);
      await expect(host.getByRole("paragraph")).toHaveJSProperty("innerText", "widget");
      await expect(host.locator("q:visible")).toHaveCount(0);
    });

    test("it keeps partial deletions visible and updates the view on edit, undo and redo", async ({
      customEditor,
    }) => {
      const { host, setShowChanges, undo, redo } = customEditor;
      await host.evaluate((element) => {
        element.innerHTML = "<ol><li>ab</li><li>cd</li></ol>";
      });
      const item = host.locator("li").first();
      await setShowChanges(false);
      await placeCaret(item, "end");
      await host.press("Backspace");
      await expect(item).toHaveJSProperty("innerText", "a");
      await expect(item).toBeVisible();

      await host.press("Backspace");
      await expect(item).toBeHidden();
      expect(await undo()).toBe(true);
      await expect(item).toBeVisible();
      expect(await redo()).toBe(true);
      await expect(item).toBeHidden();
    });

    test("it keeps the grid of a partly deleted table but hides a fully deleted table", async ({
      customEditor,
    }) => {
      const { host, setShowChanges } = customEditor;
      await host.evaluate((element) => {
        element.innerHTML = `
        <table>
          <colgroup><col span="3"></colgroup>
          <tr><td>left</td><td></td><td>right</td></tr>
        </table>`;
      });
      const table = host.getByRole("table");
      const cells = table.getByRole("cell");
      const cell = cells.first();
      await selectNode(cell);
      await host.press("Delete");
      await setShowChanges(false);
      await expect(cell).toHaveCSS("display", "table-cell");
      await expect(table).toBeVisible();

      await selectNode(table);
      await host.press("Delete");
      await expect(table).toBeHidden();
      await setShowChanges(true);
      await expect(table).toBeVisible();
      await expect(cells).toHaveText(["left", "", "right"]);
    });
  });

  test.describe("display controls and hidden-change behavior", () => {
    test("it hides the changes in its own host until they are shown again", async ({
      page,
      customEditor,
    }) => {
      const { host, executeCommand, toggleShowChanges } = customEditor;
      // The editor's stylesheet applies to the whole document, including this marker.
      await page.evaluate((className) => {
        const marker = document.createElement("span");
        marker.id = "outside-deletion";
        marker.className = className;
        marker.dataset.changeId = "outside";
        marker.textContent = "outside";
        document.body.append(marker);
      }, CUSTOM_ICE_CONFIG.markers.classes.del);
      await placeCaret(host, "end");
      await host.pressSequentially("ab");
      expect(await executeCommand("insertHTML", { data: '<img src="/favicon.svg">' })).toBe(true);
      await placeCaret(host, "start");
      await host.press("Delete");
      const insertion = host.locator(INSERTION);
      const deletion = host.locator(DELETION);

      expect(await toggleShowChanges()).toBe(false);
      await expect(deletion).toBeHidden();
      await expect(insertion).toHaveCSS("background-color", TRANSPARENT_BACKGROUND);
      await expect(insertion).toHaveCSS("white-space", "pre-wrap");
      await expect(insertion.locator("img")).toHaveCSS("filter", "none");
      await expect(page.locator("#outside-deletion")).toBeVisible();

      // Like `Element.toggleAttribute()`, a forced state is kept rather than switched.
      expect(await toggleShowChanges(false)).toBe(false);
      expect(await toggleShowChanges()).toBe(true);
      await expect(deletion).toBeVisible();
      await expect(insertion).toHaveCSS("background-color", INSERTION_BACKGROUND);
    });

    test("it toggles block marks independently and hides them with changes", async ({
      customEditor,
    }) => {
      const {
        host,
        getShowBlockMarkers,
        setShowBlockMarkers,
        setShowChanges,
        toggleShowBlockMarkers,
      } = customEditor;
      await host.evaluate((element) => {
        element.innerHTML = "<ul><li>before</li><li>after</li></ul>";
      });

      await placeCaret(host.getByRole("listitem").first(), "end");
      await host.press("Delete");
      const marker = host.locator(`${DELETION}[data-ice-block-tag="li"]`);

      expect(await getShowBlockMarkers()).toBe(true);
      expect(
        await marker.evaluate((element) => getComputedStyle(element, "::before").content),
      ).toBe('"¶"');
      expect(await toggleShowBlockMarkers(false)).toBe(false);
      expect(await getShowBlockMarkers()).toBe(false);
      expect(
        await marker.evaluate((element) => getComputedStyle(element, "::before").content),
      ).toBe("none");
      expect(await toggleShowBlockMarkers()).toBe(true);
      expect(await getShowBlockMarkers()).toBe(true);
      expect(
        await marker.evaluate((element) => getComputedStyle(element, "::before").content),
      ).toBe('"¶"');
      await expect(host).toHaveText("beforeafter");

      await setShowChanges(false);
      await expect(marker).toBeHidden();
      await setShowChanges(true);
      await expect(marker).toBeVisible();
      expect(
        await marker.evaluate((element) => getComputedStyle(element, "::before").content),
      ).toBe('"¶"');
      await setShowBlockMarkers(false);
      expect(await getShowBlockMarkers()).toBe(false);
      expect(await toggleShowBlockMarkers()).toBe(true);
      expect(await toggleShowBlockMarkers(false)).toBe(false);
      expect(
        await marker.evaluate((element) => getComputedStyle(element, "::before").content),
      ).toBe("none");
    });

    test("it keeps tracking edits while the changes are hidden", async ({ customEditor }) => {
      const { host, setShowChanges } = customEditor;
      const insertion = host.locator(INSERTION);
      const deletion = host.locator(DELETION);
      await setInitialText(host, "zero one two three");
      await placeCaret(host, "zero one".length);
      await pressRepeatedly(host.page(), "Shift+ArrowRight", " two three".length);
      await host.press("Delete");
      await setShowChanges(false);

      // The word before the hidden deletion is deleted, and joins it.
      await placeCaret(host, "end");
      await host.press("ControlOrMeta+Backspace");
      await expect(deletion).toHaveText("one two three");

      await host.pressSequentially("four");
      await expect(insertion).toHaveText("four");
      await expect(insertion).toBeVisible();
    });

    test("it keeps showing or hiding the changes out of edits and their history", async ({
      customEditor,
    }) => {
      const { host, setShowChanges, undo } = customEditor;
      const insertion = host.locator(INSERTION);
      const deletion = host.locator(DELETION);
      await placeCaret(host, "end");
      await host.press("Backspace");
      await startComposition(host, ["ni", "に"]);

      // Committing replays the composition without restoring the host as it was before.
      await setShowChanges(false);
      await commitComposition(host, "に");
      await expect(insertion).toHaveText("に");
      await expect(deletion).toBeHidden();

      expect(await undo()).toBe(true);
      await expect(insertion).toHaveCount(0);
      await expect(deletion).toBeHidden();
    });

    test("it can start with the changes hidden and stops hiding them when destroyed", async ({
      page,
    }) => {
      const tracker = await page.evaluateHandle(async () => {
        const source = "/src/InlineChangeEditor.ts";
        const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(source);
        const host = document.createElement("div");
        host.id = "hidden-changes-editor";
        host.innerHTML = `
        <p>
          <ins class="ice-insert" data-change-id="1">new</ins>
          <q><del class="ice-delete" data-change-id="2">old</del></q>
        </p>`;
        document.body.append(host);
        return new InlineChangeEditor(host, { display: { showChanges: false } });
      });
      const host = page.locator("#hidden-changes-editor");
      const quote = host.locator("q");
      const insertion = host.locator("ins");
      const deletion = host.locator("del");

      // Hidden insertions also lose the underline that browsers give `ins` elements.
      await expect(quote).toBeHidden();
      await expect(insertion).toHaveCSS("text-decoration-line", "none");
      await expect(insertion).toHaveCSS("background-color", TRANSPARENT_BACKGROUND);

      // External edits can move the deleted quote or give it live content again.
      const display = await quote.evaluate((element) => {
        const sibling = document.createElement("em");
        sibling.textContent = "live";
        element.before(sibling);
        // The old path must not hide the new sibling even before mutation observers run.
        return getComputedStyle(sibling).display;
      });
      expect(display).not.toBe("none");
      await expect(quote).toBeHidden();
      await quote.evaluate((element) => {
        const image = document.createElement("img");
        image.src = "/favicon.svg";
        element.append(image);
      });
      await expect(quote.getByRole("img")).toBeVisible();
      await expect(deletion).toBeHidden();

      const addedInsertion = host.locator("#added-insertion");
      await host.evaluate((element) => {
        const marker = document.createElement("ins");
        marker.id = "added-insertion";
        marker.className = "ice-insert";
        marker.dataset.changeId = "added";
        marker.dataset.userId = "user2";
        marker.textContent = "added";
        element.append(marker);
      });
      await expect(addedInsertion).toHaveAttribute(
        "data-ice-user-style",
        String(getDefaultUserStyleIndex("user2")),
      );

      await tracker.evaluate((editor) => editor.destroy());
      await expect(host).not.toHaveAttribute(HIDE_CHANGES_ATTRIBUTE);
      await tracker.dispose();
    });

    test("it styles custom markers that are loaded, added or edited while the changes are shown", async ({
      page,
    }) => {
      const loaded = await page.evaluate(
        async ([config, changeType]) => {
          const source = "/src/InlineChangeEditor.ts";
          const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(
            source
          );
          const host = document.createElement("div");
          host.id = "replaced-content-editor";
          document.body.append(host);
          const editor = new InlineChangeEditor(host, config);
          host.innerHTML =
            '<span class="custom-insert" data-change-id="1" data-user-id="user2">loaded</span>';
          editor.setContentReplaced();
          const marker = host.querySelector("span");
          return [marker?.getAttribute(changeType), marker?.dataset.iceUserStyle];
        },
        [CUSTOM_ICE_CONFIG, CHANGE_TYPE_ATTRIBUTE] as const,
      );
      expect(loaded).toEqual(["ins", String(getDefaultUserStyleIndex("user2"))]);

      const host = page.locator("#replaced-content-editor");
      const insertion = host.locator(INSERTION);
      const deletion = host.locator(DELETION);
      await host.evaluate((element) => {
        const marker = document.createElement("span");
        marker.className = "custom-delete";
        marker.dataset.changeId = "2";
        marker.dataset.userId = "user1";
        marker.textContent = "added";
        element.append(marker);
        element.querySelector("span")?.setAttribute("data-user-id", "user1");
      });
      const userStyle = String(getDefaultUserStyleIndex("user1"));
      await expect(deletion).toHaveAttribute(CHANGE_TYPE_ATTRIBUTE, "del");
      await expect(deletion).toHaveAttribute(USER_STYLE_ATTRIBUTE, userStyle);
      await expect(deletion).toHaveCSS("background-color", DELETION_BACKGROUND);
      await expect(insertion).toHaveAttribute(USER_STYLE_ATTRIBUTE, userStyle);
      await expect(insertion).toHaveCSS("background-color", INSERTION_BACKGROUND);
    });
  });
});
