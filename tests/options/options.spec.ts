import { test } from "@fixtures/editor";
import {
  DELETION_BACKGROUND,
  DELETION_FILTER,
  getChangeId,
  INSERTION_BACKGROUND,
  INSERTION_FILTER,
  markerSelector,
  TRANSPARENT_BACKGROUND,
} from "@helpers/changes";
import { placeCaret } from "@helpers/selection";
import { CUSTOM_ICE_CONFIG, MARKER_STYLESHEET, MOCK_USER, SECOND_USER } from "@mocks";
import { expect } from "@playwright/test";
import { CHANGE_TYPE_ATTRIBUTE, SHARED_COLORS_ATTRIBUTE } from "@/changes/markerStyles";

const CUSTOM_INSERTION_BACKGROUND = "rgb(1, 2, 3)";
const CUSTOM_DELETION_BACKGROUND = "rgb(4, 5, 6)";

test.describe("editor options", () => {
  test.describe("marker descriptions", () => {
    test("it labels existing insertion, deletion and empty-boundary markers", async ({ page }) => {
      const timestamp = "2026-01-01T09:30:00.000Z";
      await page.evaluate(async (lastUpdatedAt) => {
        const source = "/src/InlineChangeEditor.ts";
        const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(source);
        const host = document.createElement("div");
        host.id = "described-markers";
        host.innerHTML = `
        <ins class="ice-insert" data-change-id="insert" data-user-name="Ada"
          data-last-change-timestamp="${lastUpdatedAt}">added</ins>
        <del class="ice-delete" data-change-id="delete" data-user-name="Ada"
          data-last-change-timestamp="${lastUpdatedAt}">removed</del>
        <p><del class="ice-delete" data-change-id="boundary" data-user-name="Ada"
          data-last-change-timestamp="${lastUpdatedAt}" data-ice-block-tag="p"></del></p>`;
        document.body.append(host);
        new InlineChangeEditor(host);
      }, timestamp);

      const host = page.locator("#described-markers");
      const localizedDate = await page.evaluate(
        (value) => new Date(value).toLocaleString(),
        timestamp,
      );
      for (const [selector, type, content] of [
        ["ins", "Insertion", "content"],
        ["del[data-change-id=delete]", "Deletion", "content"],
        ["del[data-change-id=boundary]", "Deletion", "block break"],
      ]) {
        const marker = host.locator(selector);
        const label = await marker.getAttribute("aria-label");
        expect(label).toContain(`${type}: ${content}\nAuthor: Ada\nLast updated ${localizedDate}.`);
        expect(await marker.getAttribute("title")).toBe(label);
      }
    });

    test("it describes the markers of replaced content without recording an edit", async ({
      page,
    }) => {
      const result = await page.evaluate(async () => {
        const source = "/src/InlineChangeEditor.ts";
        const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(source);
        const host = document.createElement("div");
        host.textContent = "start";
        document.body.append(host);
        const editor = new InlineChangeEditor(host);
        const events: string[] = [];
        host.addEventListener("ice-change", (event) => events.push(event.detail.inputType));
        host.innerHTML =
          '<ins class="ice-insert" data-change-id="loaded" data-user-name="Ada">added</ins>';
        const marker = host.querySelector("ins");
        const before = marker?.getAttribute("aria-label");
        editor.notifyContentReplaced();

        return {
          before,
          label: marker?.getAttribute("aria-label"),
          title: marker?.getAttribute("title"),
          events,
          canUndo: editor.canUndo(),
        };
      });

      expect(result.before).toBeNull();
      expect(result.label).toContain("Insertion: content\nAuthor: Ada");
      expect(result.title).toBe(result.label);
      expect(result.events).toEqual([]);
      expect(result.canUndo).toBe(false);
    });

    test("it supports localized descriptions for marker labels", async ({ page }) => {
      const tracker = await page.evaluateHandle(async () => {
        const source = "/src/InlineChangeEditor.ts";
        const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(source);
        const host = document.createElement("div");
        host.id = "localized-markers";
        host.innerHTML =
          '<p><del class="ice-delete" data-change-id="boundary" data-user-name="Ada" data-last-change-timestamp="2026-01-01T09:30:00.000Z" data-ice-block-tag="li"></del></p>';
        document.body.append(host);
        return new InlineChangeEditor(host, {
          formatMarkerDescription: ({ type, author, lastUpdatedAt, blockTag, text }) =>
            `localized ${type} ${blockTag ?? text} ${author} ${lastUpdatedAt}`,
        });
      });

      const marker = page.locator("#localized-markers del");
      const label = await marker.getAttribute("aria-label");
      expect(label).toBe("localized del li Ada 2026-01-01T09:30:00.000Z");
      expect(await marker.getAttribute("title")).toBe(label);
      expect(
        await tracker.evaluate((editor) => typeof editor.getOption("formatMarkerDescription")),
      ).toBe("function");
    });
  });

  test.describe("block marker display", () => {
    test("it shows block marks by default without exposing the pilcrow to screen readers", async ({
      page,
    }) => {
      const tracker = await page.evaluateHandle(async () => {
        const source = "/src/InlineChangeEditor.ts";
        const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(source);
        const host = document.createElement("div");
        host.id = "default-block-markers";
        host.innerHTML = "<p>paragraph</p>\n<p><strong>bold text</strong></p>";
        document.body.append(host);
        return new InlineChangeEditor(host);
      });
      const host = page.locator("#default-block-markers");

      await placeCaret(host.getByRole("paragraph").first(), "end");
      await page.keyboard.press("Delete");

      const marker = host.locator(`${markerSelector("del")}[data-ice-block-tag="p"]`);

      expect(await tracker.evaluate((editor) => editor.getOption("display").showBlockMarkers)).toBe(
        true,
      );
      await expect(host).toHaveAttribute("data-ice-show-block-markers");
      await expect(marker).toBeVisible();
      expect(await marker.ariaSnapshot()).not.toContain("¶");
      await expect(marker).toHaveCSS("content", '"¶" / ""', { pseudo: "before" });
      await tracker.evaluate((editor) => editor.destroy());
      await expect(host).not.toHaveAttribute("data-ice-show-block-markers");
    });

    test("it initializes block marks from the showBlockMarkers option", async ({ page }) => {
      const tracker = await page.evaluateHandle(async () => {
        const source = "/src/InlineChangeEditor.ts";
        const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(source);
        const host = document.createElement("div");
        host.id = "configured-block-markers";
        host.innerHTML =
          '<p><del class="ice-delete" data-change-id="change" data-ice-block-tag="p"></del></p>';
        document.body.append(host);
        return new InlineChangeEditor(host, { display: { showBlockMarkers: true } });
      });
      const host = page.locator("#configured-block-markers");
      const marker = host.locator("del[data-ice-block-tag]");

      expect(await tracker.evaluate((editor) => editor.getOption("display").showBlockMarkers)).toBe(
        true,
      );
      await expect(host).toHaveAttribute("data-ice-show-block-markers");
      await expect(marker).toHaveCSS("content", '"¶" / ""', { pseudo: "before" });

      await tracker.evaluate((editor) => editor.destroy());
      await expect(host).not.toHaveAttribute("data-ice-show-block-markers");
    });
  });

  test.describe("structural cleanup and author permissions", () => {
    test("it toggles cleanup of empty structural shells", async ({ page }) => {
      const tracker = await page.evaluateHandle(async () => {
        const source = "/src/InlineChangeEditor.ts";
        const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(source);
        const host = document.createElement("div");
        document.body.append(host);
        return new InlineChangeEditor(host);
      });

      expect(await tracker.evaluate((editor) => editor.toggleCleanupEmptyShells(false))).toBe(
        false,
      );
      expect(
        await tracker.evaluate((editor) => editor.getOption("changes").cleanupEmptyShells),
      ).toBe(false);
      expect(await tracker.evaluate((editor) => editor.toggleCleanupEmptyShells(true))).toBe(true);
      expect(
        await tracker.evaluate((editor) => editor.getOption("changes").cleanupEmptyShells),
      ).toBe(true);
    });

    test("it allows editing other users' insertions by default and exposes the toggle", async ({
      page,
    }) => {
      const tracker = await page.evaluateHandle(async () => {
        const source = "/src/InlineChangeEditor.ts";
        const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(source);
        const host = document.createElement("div");
        document.body.append(host);
        return new InlineChangeEditor(host);
      });

      expect(
        await tracker.evaluate(
          (editor) => editor.getOption("changes").allowEditingOtherUsersChanges,
        ),
      ).toBe(true);
      expect(
        await tracker.evaluate((editor) => editor.toggleAllowEditingOtherUsersChanges(false)),
      ).toBe(false);
      expect(
        await tracker.evaluate(
          (editor) => editor.getOption("changes").allowEditingOtherUsersChanges,
        ),
      ).toBe(false);
      expect(
        await tracker.evaluate((editor) => editor.toggleAllowEditingOtherUsersChanges(true)),
      ).toBe(true);
      await tracker.evaluate((editor) => editor.destroy());
    });

    test("it prevents editing other users' insertions but still allows resolution", async ({
      page,
    }) => {
      const tracker = await page.evaluateHandle(async () => {
        const source = "/src/InlineChangeEditor.ts";
        const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(source);
        const host = document.createElement("div");
        host.id = "permission-editor";
        host.textContent = "start";
        document.body.append(host);
        return new InlineChangeEditor(host, {
          changes: { allowEditingOtherUsersChanges: false },
        });
      });
      const host = page.locator("#permission-editor");

      await placeCaret(host, "end");
      await tracker.evaluate((editor, user) => editor.setUser(user), SECOND_USER);
      await tracker.evaluate((editor) => editor.executeCommand("insertText", { data: "foreign" }));
      const insertion = host.locator("ins[data-change-id]");
      await expect(insertion).toHaveText("foreign");

      await tracker.evaluate((editor, user) => editor.setUser(user), MOCK_USER);
      await host.evaluate((element) => {
        const marker = element.querySelector("ins[data-change-id]");
        if (!marker) {
          throw new Error("Expected insertion marker");
        }
        const range = element.ownerDocument.createRange();
        range.selectNodeContents(marker);
        const selection = element.ownerDocument.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
      });
      expect(await tracker.evaluate((editor) => editor.executeCommand("deleteContent"))).toBe(
        false,
      );
      await expect(insertion).toHaveText("foreign");

      expect(
        await tracker.evaluate((editor) => {
          const permissionHost = document.querySelector("#permission-editor");
          const text = permissionHost?.querySelector("ins[data-change-id]")?.firstChild;
          if (!(text instanceof Text)) {
            throw new Error("Expected insertion text");
          }
          const range = document.createRange();
          range.setStart(text, text.length);
          range.collapse(true);
          return editor.executeCommand("insertText", { data: "blocked", range });
        }),
      ).toBe(false);
      expect(
        await host.evaluate((element) => {
          const text = element.querySelector("ins[data-change-id]")?.firstChild;
          if (!(text instanceof Text)) {
            throw new Error("Expected insertion text");
          }
          const range = new StaticRange({
            startContainer: text,
            startOffset: text.length,
            endContainer: text,
            endOffset: text.length,
          });
          return !element.dispatchEvent(
            new CustomEvent("ice-command-request", {
              detail: { command: "insertText", data: "blocked", range },
              cancelable: true,
            }),
          );
        }),
      ).toBe(false);
      await expect(insertion).toHaveText("foreign");

      await host.evaluate((element) => {
        const marker = element.querySelector("ins[data-change-id]");
        const text = marker?.firstChild;
        if (!(text instanceof Text)) {
          throw new Error("Expected insertion text");
        }
        element.ownerDocument.getSelection()?.collapse(text, text.length);
      });
      expect(
        await tracker.evaluate((editor) =>
          editor.executeCommand("insertText", { data: "blocked" }),
        ),
      ).toBe(false);
      await host.pressSequentially("blocked");
      await expect(insertion).toHaveText("foreign");

      await tracker.evaluate((editor, user) => editor.setUser(user), SECOND_USER);
      await host.pressSequentially("mine");
      await expect(insertion).toHaveText("foreignmine");

      await tracker.evaluate((editor, user) => editor.setUser(user), MOCK_USER);
      await tracker.evaluate((editor) => editor.setEnabled(false));
      await host.pressSequentially("paused");
      await expect(insertion).toHaveText("foreignmine");
      const changeId = await insertion.getAttribute("data-change-id");
      if (!changeId) {
        throw new Error("Expected insertion change ID");
      }
      expect(await tracker.evaluate((editor, id) => editor.acceptChange(id), changeId)).toBe(true);
      await expect(insertion).toHaveCount(0);
      await tracker.evaluate((editor) => editor.destroy());
    });

    test("it reports whether the current user may edit a range or the selection", async ({
      page,
    }) => {
      const result = await page.evaluate(async (owner) => {
        const source = "/src/InlineChangeEditor.ts";
        const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(source);
        const host = document.createElement("div");
        host.innerHTML = `start<ins class="ice-insert" data-change-id="foreign" data-user-id="${owner}">foreign</ins>`;
        document.body.append(host);
        const editor = new InlineChangeEditor(host, {
          changes: { allowEditingOtherUsersChanges: false },
        });
        const [own, foreign] = [host.firstChild, host.querySelector("ins")?.firstChild];
        if (!own || !foreign) {
          throw new Error("Expected plain and inserted text");
        }
        const canEditIn = (text: Node) =>
          editor.canEditRange(
            new StaticRange({
              startContainer: text,
              startOffset: 1,
              endContainer: text,
              endOffset: 2,
            }),
          );
        const selection = document.getSelection();
        selection?.collapse(foreign, 1);
        const atSelection = editor.canEditRange();
        selection?.removeAllRanges();
        const withoutSelection = editor.canEditRange();
        const protectedRanges = [canEditIn(own), canEditIn(foreign)];
        editor.setAllowEditingOtherUsersChanges(true);
        const allowed = canEditIn(foreign);
        editor.destroy();

        return {
          atSelection,
          withoutSelection,
          protectedRanges,
          allowed,
          destroyed: canEditIn(own),
        };
      }, SECOND_USER.id);

      expect(result).toEqual({
        atSelection: false,
        withoutSelection: false,
        protectedRanges: [true, false],
        allowed: true,
        destroyed: false,
      });
    });
  });

  test.describe("marker styling and customization", () => {
    test("it differentiates authors by default and can use shared insertion and deletion colors", async ({
      page,
    }) => {
      const result = await page.evaluate(async (sharedColors) => {
        const source = "/src/InlineChangeEditor.ts";
        const { InlineChangeEditor } = await import(source);
        const content =
          '<ins class="ice-insert" data-change-id="1" data-user-id="user1">first added</ins>'
          + '<del class="ice-delete" data-change-id="2" data-user-id="user1">first removed</del>'
          + '<ins class="ice-insert" data-change-id="3" data-user-id="user2">second added</ins>'
          + '<del class="ice-delete" data-change-id="4" data-user-id="user2">second removed</del>';
        const enabledHost = document.createElement("div");
        enabledHost.id = "differential-colors-enabled";
        enabledHost.innerHTML = content;
        document.body.append(enabledHost);
        const enabledEditor = new InlineChangeEditor(enabledHost);
        const enabledColors = [...enabledHost.querySelectorAll("ins, del")].map(
          (marker) => getComputedStyle(marker).backgroundColor,
        );
        enabledEditor.setDifferentialColors(false);
        const sharedColorsMarked = enabledHost.hasAttribute(sharedColors);
        const sharedColorValues = [...enabledHost.querySelectorAll("ins, del")].map(
          (marker) => getComputedStyle(marker).backgroundColor,
        );
        enabledEditor.setDifferentialColors(true);
        const range = document.createRange();
        range.selectNodeContents(enabledHost);
        range.collapse(false);
        const selection = window.getSelection();
        if (!selection) {
          throw new Error("Selection is unavailable");
        }
        selection.removeAllRanges();
        selection.addRange(range);
        enabledEditor.setUser({ id: "user3", name: "Third user" });
        enabledEditor.executeCommand("insertText", { data: "created" });
        const generatedMarker = enabledHost.querySelector<HTMLElement>('ins[data-user-id="user3"]');
        const generatedStyleIndex = generatedMarker?.getAttribute("data-ice-user-style");
        const generatedColor = generatedMarker && getComputedStyle(generatedMarker).backgroundColor;
        enabledEditor.destroy();

        const disabledHost = document.createElement("div");
        disabledHost.id = "differential-colors-disabled";
        disabledHost.innerHTML = content;
        document.body.append(disabledHost);
        const disabledEditor = new InlineChangeEditor(disabledHost, {
          tracking: { enabled: false },
          display: { differentialColors: false },
        });
        const disabledColors = [...disabledHost.querySelectorAll("ins, del")].map(
          (marker) => getComputedStyle(marker).backgroundColor,
        );
        disabledEditor.destroy();
        return {
          enabledColors,
          sharedColorsMarked,
          sharedColors: sharedColorValues,
          disabledColors,
          disabledRestored: !disabledHost.hasAttribute(sharedColors),
          generatedColor,
          generatedStyleIndex,
        };
      }, SHARED_COLORS_ATTRIBUTE);

      expect(result.enabledColors[0]).toBe(INSERTION_BACKGROUND);
      expect(result.enabledColors[1]).toBe(DELETION_BACKGROUND);
      expect(result.enabledColors[2]).not.toBe(result.enabledColors[0]);
      expect(result.enabledColors[3]).not.toBe(result.enabledColors[1]);
      expect(result.enabledColors[2]).not.toBe(result.enabledColors[3]);
      expect(result.sharedColorsMarked).toBe(true);
      expect(result.sharedColors).toEqual([
        INSERTION_BACKGROUND,
        DELETION_BACKGROUND,
        INSERTION_BACKGROUND,
        DELETION_BACKGROUND,
      ]);
      expect(result.generatedStyleIndex).not.toBeNull();
      expect(result.generatedColor).not.toBe(INSERTION_BACKGROUND);
      expect(result.disabledColors).toEqual([
        INSERTION_BACKGROUND,
        DELETION_BACKGROUND,
        INSERTION_BACKGROUND,
        DELETION_BACKGROUND,
      ]);
      expect(result.disabledRestored).toBe(true);
    });

    test("it highlights custom markers by default, which page CSS overrides", async ({
      page,
      customEditor,
    }) => {
      const { host } = customEditor;
      const insertion = host.locator(markerSelector("ins", CUSTOM_ICE_CONFIG.markers));
      const deletion = host.locator(markerSelector("del", CUSTOM_ICE_CONFIG.markers));
      await placeCaret(host, "end");
      await host.pressSequentially("ab");
      await placeCaret(host, "start");
      await host.press("Delete");
      await expect(insertion).toHaveAttribute(CHANGE_TYPE_ATTRIBUTE, "ins");
      await expect(deletion).toHaveAttribute(CHANGE_TYPE_ATTRIBUTE, "del");
      await expect(insertion).toHaveCSS("background-color", INSERTION_BACKGROUND);
      await expect(deletion).toHaveCSS("background-color", DELETION_BACKGROUND);

      // Adopted sheets come after the page's sheets, but their rules have zero specificity.
      await page.addStyleTag({
        content: `
        .custom-insert { background-color: ${CUSTOM_INSERTION_BACKGROUND}; }
        .custom-delete { background-color: ${CUSTOM_DELETION_BACKGROUND}; }
      `,
      });
      await expect(insertion).toHaveCSS("background-color", CUSTOM_INSERTION_BACKGROUND);
      await expect(deletion).toHaveCSS("background-color", CUSTOM_DELETION_BACKGROUND);
    });

    test("it adopts configured stylesheets after the default one and removes only its adoptions", async ({
      page,
    }) => {
      const result = await page.evaluate(async () => {
        const source = "/src/InlineChangeEditor.ts";
        const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(source);
        // A shadow root keeps the demo editor's sheets out.
        const shadowHost = document.createElement("div");
        const root = shadowHost.attachShadow({ mode: "open" });
        const markup =
          '<ins class="ice-insert" data-change-id="1" data-user-id="ada">added</ins>'
          + '<ins class="ice-insert" data-change-id="2">plain</ins>'
          + '<del class="ice-delete" data-change-id="3" data-user-id="ada">removed</del>';
        root.innerHTML = `<div id="first">${markup}</div><div id="second">${markup}</div>`;
        document.body.append(shadowHost);
        const [first, second] = root.querySelectorAll("div");
        if (!first || !second) {
          throw new Error("Expected two hosts");
        }
        const authors = new CSSStyleSheet();
        authors.replaceSync('ins[data-user-id="ada"] { background-color: rgb(1, 2, 3); }');
        root.adoptedStyleSheets = [authors];
        // A zero-specificity rule only wins over the default stylesheet by coming after it.
        const deletionRule = ":where(del) { background-color: rgb(4, 5, 6); }";
        const stylesheets = [authors, deletionRule];
        const firstEditor = new InlineChangeEditor(first, { stylesheets });
        const secondEditor = new InlineChangeEditor(second, { stylesheets: [authors] });
        stylesheets.length = 0;

        const style = (selector: string) => {
          const marker = first.querySelector(selector);
          if (!marker) {
            throw new Error(`Expected ${selector}`);
          }
          return getComputedStyle(marker);
        };
        const resolved = firstEditor.getOption("stylesheets");
        const styled = {
          author: style("ins[data-user-id]").backgroundColor,
          plain: style("ins:not([data-user-id])").backgroundColor,
          whiteSpace: style("ins").whiteSpace,
          deletion: style("del").backgroundColor,
        };
        firstEditor.setShowChanges(false);
        const hiddenDisplay = style("del").display;
        const adoptedCount = root.adoptedStyleSheets.length;
        firstEditor.destroy();
        const afterFirst = root.adoptedStyleSheets.filter((sheet) => sheet === authors).length;
        // The second editor's configured sheet stays after its built-in one.
        const orderKeptAfterFirst = root.adoptedStyleSheets.at(-1) === authors;
        const deletionStyledAfterFirst = style("del").backgroundColor === "rgb(4, 5, 6)";
        secondEditor.destroy();
        return {
          styled,
          hiddenDisplay,
          resolvedFrozen: Object.isFrozen(resolved),
          resolvedSheet: resolved[0] === authors,
          resolvedText: resolved[1],
          adoptedCount,
          afterFirst,
          orderKeptAfterFirst,
          deletionStyledAfterFirst,
          remaining: root.adoptedStyleSheets.length === 1 && root.adoptedStyleSheets[0] === authors,
        };
      });

      expect(result).toEqual({
        styled: {
          author: "rgb(1, 2, 3)",
          plain: INSERTION_BACKGROUND,
          whiteSpace: "pre-wrap",
          deletion: "rgb(4, 5, 6)",
        },
        hiddenDisplay: "none",
        resolvedFrozen: true,
        resolvedSheet: true,
        resolvedText: ":where(del) { background-color: rgb(4, 5, 6); }",
        // A default sheet per editor, the page's sheet, then each editor's own sheets.
        adoptedCount: 8,
        afterFirst: 2,
        orderKeptAfterFirst: true,
        deletionStyledAfterFirst: false,
        remaining: true,
      });
    });

    test("it parses stylesheet text in the host's window and leaves no sheets when one is rejected", async ({
      page,
    }) => {
      const result = await page.evaluate(async () => {
        const source = "/src/InlineChangeEditor.ts";
        const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(source);
        const frame = document.createElement("iframe");
        document.body.append(frame);
        const frameDocument = frame.contentDocument;
        const frameWindow = frameDocument?.defaultView;
        if (!frameDocument || !frameWindow) {
          throw new Error("Expected a same-origin frame");
        }
        const pageSheet = new frameWindow.CSSStyleSheet();
        frameDocument.adoptedStyleSheets = [pageSheet];
        const host = frameDocument.createElement("div");
        host.innerHTML = '<ins class="ice-insert" data-change-id="1">added</ins>';
        frameDocument.body.append(host);

        const editor = new InlineChangeEditor(host, {
          stylesheets: ["ins { color: rgb(9, 8, 7); }"],
        });
        const marker = host.querySelector("ins");
        const color = marker && frameWindow.getComputedStyle(marker).color;
        editor.destroy();

        let error = "";
        try {
          // The sheet belongs to the outer window, so the frame's document rejects it.
          new InlineChangeEditor(host, {
            display: { differentialColors: false },
            stylesheets: [new CSSStyleSheet()],
          });
        } catch (caught) {
          // The frame's document throws an exception of the frame's realm.
          error = caught instanceof frameWindow.DOMException ? caught.name : String(caught);
        }
        return {
          color,
          error,
          adopted:
            frameDocument.adoptedStyleSheets.length === 1
            && frameDocument.adoptedStyleSheets[0] === pageSheet,
          attributes: host.getAttributeNames(),
        };
      });

      expect(result).toEqual({
        color: "rgb(9, 8, 7)",
        error: "NotAllowedError",
        adopted: true,
        attributes: [],
      });
    });

    test("the standalone stylesheet highlights saved markers only", async ({ page }) => {
      await page.evaluate((styles) => {
        const host = document.createElement("div");
        host.id = "saved-markers";
        const root = host.attachShadow({ mode: "open" });
        const style = document.createElement("style");
        style.textContent = styles;
        root.append(style);
        const content = document.createElement("div");
        content.dataset.iceShowBlockMarkers = "";
        content.innerHTML = `
        <ins class="ice-insert" data-change-id="1">added<img><video></video><audio></audio></ins>
        <del class="ice-delete" data-change-id="2">removed<img><video></video><audio></audio></del>
        <span class="custom-insert" data-change-id="3" data-ice-change-type="ins">custom</span>
        <del class="ice-delete" data-change-id="4" data-ice-block-tag="p"></del>
        <ins class="ice-insert">ordinary</ins>
      `;
        root.append(content);
        document.body.append(host);
      }, MARKER_STYLESHEET);

      const host = page.locator("#saved-markers");
      const insertions = host.locator("ins[data-change-id]");
      const deletions = host.locator('del[data-change-id="2"]');
      const boundary = host.locator("del[data-ice-block-tag]");
      const customInsertion = host.locator("span[data-change-id]");
      const ordinaryInsertion = host.locator("ins:not([data-change-id])");

      await expect(insertions).toHaveCSS("background-color", INSERTION_BACKGROUND);
      await expect(insertions).toHaveCSS("white-space", "pre-wrap");
      await expect(deletions).toHaveCSS("background-color", DELETION_BACKGROUND);
      await expect(boundary).toHaveCSS("content", '"¶" / ""', { pseudo: "before" });
      for (const media of ["img", "video", "audio"]) {
        await expect(insertions.locator(media)).toHaveCSS("filter", INSERTION_FILTER);
        await expect(deletions.locator(media)).toHaveCSS("filter", DELETION_FILTER);
      }
      await expect(customInsertion).toHaveCSS("background-color", INSERTION_BACKGROUND);
      await expect(ordinaryInsertion).toHaveCSS("background-color", TRANSPARENT_BACKGROUND);
    });

    test("it supports multiple class names in marker configuration", async ({ page }) => {
      await page.evaluate(async () => {
        const source = "/src/InlineChangeEditor.ts";
        const { InlineChangeEditor } = await import(source);
        const host = document.createElement("div");
        host.id = "multi-class-editor";
        host.textContent = "start";
        document.body.append(host);
        new InlineChangeEditor(host, {
          markers: {
            tags: { ins: "span", del: "span" },
            classes: { ins: "custom insertion", del: "custom deletion" },
          },
        });
      });

      const host = page.locator("#multi-class-editor");
      const insertion = host.locator('span[data-change-id][class~="custom"][class~="insertion"]');
      await placeCaret(host, "end");
      await host.pressSequentially("abc");
      await expect(insertion).toHaveCount(1);
      await expect(insertion).toHaveText("abc");

      await placeCaret(insertion, 1);
      await host.pressSequentially("x");
      await expect(insertion).toHaveCount(1);
      await expect(insertion).toHaveText("axbc");
      await expect(insertion.locator("span")).toHaveCount(0);
    });

    test("it identifies markers by tag alone when no classes are configured", async ({ page }) => {
      await page.evaluate(async () => {
        const source = "/src/InlineChangeEditor.ts";
        const { InlineChangeEditor } = await import(source);
        const host = document.createElement("div");
        host.id = "classless-editor";
        host.textContent = "start";
        document.body.append(host);
        new InlineChangeEditor(host, { markers: { classes: { ins: "", del: "" } } });
      });

      const host = page.locator("#classless-editor");
      await placeCaret(host, "end");
      await host.pressSequentially("ab");
      await placeCaret(host, "start");
      await host.press("Delete");

      await expect(host.locator("ins[data-change-id]")).toHaveText("ab");
      await expect(host.locator("del[data-change-id]")).toHaveText("s");
      await expect(host.locator("[class]")).toHaveCount(0);
    });

    test("it fills in omitted marker options and accepts custom element tags", async ({ page }) => {
      await page.evaluate(async () => {
        const source = "/src/InlineChangeEditor.ts";
        const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(source);
        const host = document.createElement("div");
        host.id = "custom-element-editor";
        host.textContent = "start";
        document.body.append(host);
        new InlineChangeEditor(host, {
          markers: { tags: { ins: "ice-ins.v2", del: "ice-del.v2" } },
        });
      });

      const host = page.locator("#custom-element-editor");
      await placeCaret(host, "end");
      await host.pressSequentially("ab");
      await placeCaret(host, "start");
      await host.press("Delete");
      await host.press("Delete");

      await expect(host.locator("ice-ins\\.v2.ice-insert[data-change-id]")).toHaveText("ab");
      await expect(host.locator("ice-del\\.v2.ice-delete[data-change-id]")).toHaveText("st");
    });

    test("it rejects markers that can't tell insertions and deletions apart", async ({ page }) => {
      const result = await page.evaluate(async () => {
        const source = "/src/InlineChangeEditor.ts";
        const { InlineChangeEditor } = await import(source);
        const host = document.createElement("div");
        document.body.append(host);
        const configs = [
          { tags: { ins: "span", del: "span" }, classes: { ins: "", del: "" } },
          { tags: { ins: "span", del: "span" }, classes: { ins: "change", del: "change removed" } },
        ];
        const errors = configs.map((config) => {
          try {
            new InlineChangeEditor(host, { markers: config });
          } catch (error) {
            return error instanceof Error ? error.message : String(error);
          }
        });
        return { errors, editable: host.hasAttribute("contenteditable") };
      });

      // A deletion marker that also matches the insertion selector would be treated as both.
      expect(result.errors).toEqual(
        Array(2).fill("Insertion and deletion markers must differ in tag or class"),
      );
      expect(result.editable).toBe(false);
    });
  });

  test.describe("configuration copying and editing host", () => {
    test("it copies configuration groups and getOption results", async ({ page }) => {
      const copiedValues = await page.evaluate(async () => {
        const source = "/src/InlineChangeEditor.ts";
        const { InlineChangeEditor } = await import(source);
        const host = document.createElement("div");
        host.id = "copied-options-editor";
        host.textContent = "start";
        document.body.append(host);
        const options = {
          display: { showChanges: true },
          changes: { cleanupEmptyShells: true },
          user: { id: "user1", name: "Original" },
          markers: { classes: { ins: "original", del: "removed" } },
        };
        const editor = new InlineChangeEditor(host, options);
        options.display.showChanges = false;
        options.changes.cleanupEmptyShells = false;
        options.user.name = "Changed input";
        editor.getOption("display").showChanges = false;
        editor.getOption("changes").cleanupEmptyShells = false;
        editor.getOption("user").name = "Changed copy";
        editor.getOption("markers").classes.ins = "changed-copy";
        return {
          showChanges: editor.getOption("display").showChanges,
          cleanupEmptyShells: editor.getOption("changes").cleanupEmptyShells,
        };
      });
      expect(copiedValues).toEqual({ showChanges: true, cleanupEmptyShells: true });

      const host = page.locator("#copied-options-editor");
      await placeCaret(host, "end");
      await host.pressSequentially("ab");

      // Neither the constructor options nor getOption() results are live references.
      const insertion = host.locator("ins[data-change-id]");
      await expect(insertion).toHaveText("ab");
      await expect(insertion).toHaveClass("original");
      await expect(insertion).toHaveAttribute("data-user-name", "Original");
    });

    test("it sets the contenteditable attribute when the editor is initialized and is enabled", async ({
      page,
      editor,
    }) => {
      // Enabling tracking makes the existing article the page's only editing host.
      await expect(page.locator("[contenteditable=true]")).toHaveCount(1);
      await expect(editor).toHaveId("editor");
      await expect(editor).toHaveAttribute("contenteditable", "true");
      await expect(editor).toBeEditable();
      await expect(editor).toHaveAttribute("role", "textbox");
      await expect(editor).toHaveAttribute("aria-label", "Document editor");
      await expect(editor).toHaveAttribute("aria-multiline", "true");
    });
  });

  test.describe("configured marker behavior", () => {
    test("it uses custom markers and preserves another user's insertion when deleting it", async ({
      customEditor,
    }) => {
      const { host } = customEditor;
      const insertion = markerSelector("ins", CUSTOM_ICE_CONFIG.markers);
      const deletion = markerSelector("del", CUSTOM_ICE_CONFIG.markers);
      const inserted = host.locator(`:scope > ${insertion}`);
      const removed = host.locator(`:scope > ${deletion}`);

      await placeCaret(host, "end");
      await host.pressSequentially("abc");

      // The first author's keystrokes form one insertion using the configured tag and class.
      await expect(inserted).toHaveText("abc");
      const changeId = await getChangeId(inserted);

      await customEditor.setUser(SECOND_USER);
      await placeCaret(inserted, 1);
      await host.press("Shift+ArrowRight");
      await host.press("Backspace");

      // The second author deletes "b", leaving "a" and "c" on either side of the deletion.
      await expect(inserted).toHaveText(["a", "c"]);
      await expect(inserted.nth(0)).toHaveAttribute("aria-label", /Insertion: content/);
      await expect(inserted.nth(1)).toHaveAttribute("aria-label", /Insertion: content/);
      await expect(removed).toHaveAttribute("data-user-id", SECOND_USER.id);

      // The deleted "b" still belongs to the original author's change inside the deletion.
      const original = removed.locator(insertion);
      await expect(original).toHaveText("b");
      await expect(original).toHaveAttribute("aria-label", /Insertion: content/);
      const deletionColor = await removed.evaluate(
        (marker) => getComputedStyle(marker).backgroundColor,
      );
      await expect(original).toHaveCSS("background-color", deletionColor);
      await expect(original).toHaveAttribute("data-change-id", changeId);
      await expect(original).toHaveAttribute("data-user-id", CUSTOM_ICE_CONFIG.user.id);
    });
  });
});
