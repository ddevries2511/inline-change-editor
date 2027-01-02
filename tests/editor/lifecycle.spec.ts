import { test } from "@fixtures/editor";
import { INSERTION_BACKGROUND, markerSelector, TRANSPARENT_BACKGROUND } from "@helpers/changes";
import { copyToClipboard } from "@helpers/clipboard";
import { placeCaret } from "@helpers/selection";
import { CUSTOM_ICE_CONFIG, MOCK_USER, PARAGRAPH_TEXT, SECOND_USER } from "@mocks";
import { expect } from "@playwright/test";
import { HIDE_CHANGES_ATTRIBUTE } from "@/changes/markerStyles";

const INSERTION = markerSelector("ins", CUSTOM_ICE_CONFIG.markers);
const DELETION = markerSelector("del", CUSTOM_ICE_CONFIG.markers);

test.describe("editor lifecycle and state", () => {
  test.describe("failure recovery", () => {
    test("it releases the host when stylesheet initialization fails", async ({ page }) => {
      const state = await page.evaluate(async () => {
        const source = "/src/InlineChangeEditor.ts";
        const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(source);
        const host = document.createElement("div");
        host.textContent = "start";
        document.body.append(host);
        const replaceSync = CSSStyleSheet.prototype.replaceSync;
        CSSStyleSheet.prototype.replaceSync = () => {
          throw new Error("stylesheet failed");
        };
        let error = "";
        try {
          new InlineChangeEditor(host);
        } catch (caught) {
          error = caught instanceof Error ? caught.message : String(caught);
        } finally {
          CSSStyleSheet.prototype.replaceSync = replaceSync;
        }

        const restoredAfterFailure = host.getAttribute("contenteditable");
        const retry = new InlineChangeEditor(host);
        retry.destroy();
        return {
          error,
          restoredAfterFailure,
          restoredAfterRetry: host.getAttribute("contenteditable"),
        };
      });

      expect(state).toEqual({
        error: "stylesheet failed",
        restoredAfterFailure: null,
        restoredAfterRetry: null,
      });
    });

    test("it rolls back partial edits when marker description formatting throws", async ({
      page,
    }) => {
      const state = await page.evaluate(async () => {
        const source = "/src/InlineChangeEditor.ts";
        const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(source);
        const host = document.createElement("div");
        host.textContent = "start";
        document.body.append(host);
        const range = document.createRange();
        range.selectNodeContents(host);
        range.collapse(false);
        document.getSelection()?.addRange(range);
        let shouldThrow = true;
        const editor = new InlineChangeEditor(host, {
          formatMarkerDescription: () => {
            if (shouldThrow) {
              shouldThrow = false;
              throw new Error("formatter failed");
            }
            return "change";
          },
        });
        let error = "";
        try {
          editor.executeCommand("insertText", { data: "x" });
        } catch (caught) {
          error = caught instanceof Error ? caught.message : String(caught);
        }
        const afterFailure = { html: host.innerHTML, canUndo: editor.canUndo() };
        const retryChanged = editor.executeCommand("insertText", { data: "x" });
        return {
          error,
          afterFailure,
          retryChanged,
          htmlAfterRetry: host.innerHTML,
          canUndoAfterRetry: editor.canUndo(),
        };
      });

      expect(state).toEqual({
        error: "formatter failed",
        afterFailure: { html: "start", canUndo: false },
        retryChanged: true,
        htmlAfterRetry: expect.stringContaining(">x</ins>"),
        canUndoAfterRetry: true,
      });
    });
  });

  test.describe("demo controls", () => {
    test("the demo toggles tracking independently of showing changes", async ({
      page,
      editor,
      paragraph,
      insertions,
      deletions,
    }) => {
      const tracking = page.getByRole("checkbox", { name: "Track changes" });
      await expect(tracking).toBeChecked();
      await placeCaret(paragraph, "end");
      await editor.press("Backspace");
      await tracking.uncheck();
      await expect(deletions).toBeVisible();
      await expect(editor).toBeEditable();

      await placeCaret(paragraph, "start");
      await editor.pressSequentially("plain");
      await expect(paragraph).toHaveText(`plain${PARAGRAPH_TEXT}`);
      await expect(insertions).toHaveCount(0);

      await page.getByRole("checkbox", { name: "Show changes" }).uncheck();
      await tracking.check();
      await placeCaret(paragraph, "start");
      await editor.pressSequentially("tracked");
      await expect(insertions).toHaveText("tracked");
      await expect(deletions).toBeHidden();
    });

    test("the demo accepts or declines all changes and logs pending changes", async ({
      page,
      editor,
      paragraph,
      insertions,
      deletions,
    }) => {
      await placeCaret(paragraph, "end");
      await editor.pressSequentially("x");
      await page.getByRole("button", { name: "Accept all changes" }).click();
      await expect(insertions).toHaveCount(0);
      await expect(paragraph).toHaveText("paragraphx");

      await placeCaret(paragraph, "end");
      await editor.press("Backspace");
      await expect(deletions).toHaveText("x");

      const pendingChanges = page.waitForEvent("console", (message) =>
        message.text().startsWith("Pending changes"),
      );
      await page.getByRole("button", { name: "Log pending changes" }).click();
      const logged = await pendingChanges;
      await expect
        .poll(async () => logged.args()[1].jsonValue())
        .toEqual(expect.arrayContaining([expect.objectContaining({ type: "del", text: "x" })]));

      await page.getByRole("button", { name: "Decline all changes" }).click();
      await expect(deletions).toHaveCount(0);
      await expect(paragraph).toHaveText("paragraphx");
    });
  });

  test.describe("tracking state", () => {
    test("it only breaks a typing run when the tracking toggle changes state", async ({
      customEditor,
    }) => {
      const { host, toggleEnabled, undo, destroy } = customEditor;
      await placeCaret(host, "end");
      await host.pressSequentially("a");
      expect(await toggleEnabled(true)).toBe(true);
      await host.pressSequentially("b");
      expect(await toggleEnabled()).toBe(false);
      expect(await toggleEnabled()).toBe(true);
      await host.pressSequentially("c");

      await undo();
      await expect(host).toHaveText("startab");
      await undo();
      await expect(host).toHaveText("start");
      await destroy();
      expect(await toggleEnabled()).toBe(false);
    });

    test("it keeps the host editable but adds no markers while tracking is paused", async ({
      customEditor,
    }) => {
      const { host, setEnabled } = customEditor;
      const insertion = host.locator(INSERTION);
      const deletion = host.locator(DELETION);
      await placeCaret(host, "end");
      await host.pressSequentially("ab");
      await setEnabled(false);
      await expect(host).toHaveAttribute("contenteditable", "true");

      await placeCaret(host, "start");
      await host.pressSequentially("x");
      await host.press("Delete");
      await expect(host).toHaveText("xtartab");
      await expect(deletion).toHaveCount(0);
      await expect(insertion).toHaveText("ab");

      await setEnabled(true);
      await host.pressSequentially("y");
      await expect(insertion).toHaveText(["y", "ab"]);
    });

    test("it undoes edits made while paused in the same history as tracked edits", async ({
      customEditor,
    }) => {
      const { host, setEnabled } = customEditor;
      const insertion = host.locator(INSERTION);
      await placeCaret(host, "end");
      await host.pressSequentially("ab");
      await setEnabled(false);
      await placeCaret(host, "start");
      await host.pressSequentially("x");

      // Native undo would continue with the browser's own steps for typing it already replayed.
      await host.press("ControlOrMeta+Z");
      await expect(host).toHaveText("startab");
      await host.press("ControlOrMeta+Z");
      await expect(host).toHaveText("start");
      await expect(insertion).toHaveCount(0);

      await host.press("ControlOrMeta+Shift+Z");
      await expect(insertion).toHaveText("ab");
      await host.press("ControlOrMeta+Shift+Z");
      await expect(host).toHaveText("xstartab");
    });

    test("it reports undo and redo availability until the content is replaced", async ({
      page,
    }) => {
      const states = await page.evaluate(async () => {
        const source = "/src/InlineChangeEditor.ts";
        const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(source);
        const host = document.createElement("div");
        host.textContent = "start";
        document.body.append(host);
        const editor = new InlineChangeEditor(host);
        const log: string[] = [];
        const record = (step: string) =>
          log.push(`${step} ${editor.canUndo()},${editor.canRedo()}`);
        const insertAtStart = (data: string) => {
          const text = host.firstChild?.firstChild ?? host.firstChild;
          if (!text) {
            throw new Error("Expected content");
          }
          const range = new StaticRange({
            startContainer: text,
            startOffset: 0,
            endContainer: text,
            endOffset: 0,
          });
          editor.executeCommand("insertText", { data, range });
        };

        record("initial");
        insertAtStart("x");
        record("edit");
        editor.undo();
        record("undo");
        editor.redo();
        record("redo");
        editor.undo();
        insertAtStart("y");
        record("new edit");
        host.innerHTML = "<p>replaced</p>";
        record("external change");
        editor.notifyContentReplaced();
        record("replaced");
        insertAtStart("z");
        editor.destroy();
        record("destroyed");
        return log;
      });

      // Ordinary external changes keep the history; announcing a replacement clears it.
      expect(states).toEqual([
        "initial false,false",
        "edit true,false",
        "undo false,true",
        "redo true,false",
        "new edit true,false",
        "external change true,false",
        "replaced false,false",
        "destroyed false,false",
      ]);
    });
  });

  test.describe("change events", () => {
    test("it announces each recorded edit, undo and redo once it is applied", async ({
      page,
      customEditor,
    }) => {
      const { host, setEnabled, undo, redo } = customEditor;
      const events = await host.evaluateHandle(
        (editor, { insertion, deletion }) => {
          const log: string[] = [];
          const read = (selector: string) => {
            const markers = editor.querySelectorAll(selector);
            return Array.from(markers, (marker) => marker.textContent).join("|");
          };
          editor.ownerDocument.body.addEventListener("ice-change", (event) => {
            const target = event.target instanceof Element ? event.target.id : "";
            const flags = [event.composed, event.cancelable].join(",");
            log.push(
              `${event.detail.inputType} ${target} ${flags} +${read(insertion)} -${read(deletion)}`,
            );
          });
          return log;
        },
        { insertion: INSERTION, deletion: DELETION },
      );

      await setEnabled(false);
      await placeCaret(host, "start");
      await host.pressSequentially("x");
      await setEnabled(true);
      await placeCaret(host, "end");
      await host.pressSequentially("ab");
      await placeCaret(host, "start");
      await host.press("Delete");
      await undo();
      await redo();
      await copyToClipboard(page, "<b>c</b>");
      await placeCaret(host, "end");
      await host.press("ControlOrMeta+V");

      // Edits while paused are announced without markers; listeners see the markers updated.
      expect(await events.jsonValue()).toEqual([
        "insertText custom-editor true,false + -",
        "insertText custom-editor true,false +a -",
        "insertText custom-editor true,false +ab -",
        "deleteContentForward custom-editor true,false +ab -x",
        "historyUndo custom-editor true,false +ab -",
        "historyRedo custom-editor true,false +ab -x",
        "insertFromPaste custom-editor true,false +abc -x",
      ]);
    });

    test("it announces option changes once the value and host are updated", async ({
      customEditor,
    }) => {
      const {
        host,
        setEnabled,
        setShowChanges,
        toggleShowChanges,
        setShowBlockMarkers,
        toggleShowBlockMarkers,
        setUser,
        destroy,
      } = customEditor;
      const events = await host.evaluateHandle((editor, hiddenAttribute) => {
        const log: string[] = [];
        editor.ownerDocument.body.addEventListener("ice-option-change", (event) => {
          const target = event.target instanceof Element ? event.target.id : "";
          const flags = [event.composed, event.cancelable].join(",");
          const view = editor.hasAttribute(hiddenAttribute) ? "hidden" : "shown";
          log.push(`${event.detail.option} ${target} ${flags} ${view}`);
        });
        return log;
      }, HIDE_CHANGES_ATTRIBUTE);

      // Setting an option to its current value announces nothing.
      await setEnabled(true);
      await setEnabled(false);
      await setShowChanges(false);
      await toggleShowChanges(false);
      await setShowBlockMarkers(true);
      await toggleShowBlockMarkers();
      await setUser(MOCK_USER);
      await setUser({ ...MOCK_USER, name: "Renamed" });
      await setUser(SECOND_USER);
      await destroy();
      await setUser(MOCK_USER);
      await setEnabled(true);

      expect(await events.jsonValue()).toEqual([
        "tracking custom-editor true,false shown",
        "display custom-editor true,false hidden",
        "display custom-editor true,false hidden",
        "user custom-editor true,false hidden",
        "user custom-editor true,false hidden",
      ]);
    });
  });

  test.describe("host lifecycle", () => {
    test("it restores the host and stops tracking when destroyed", async ({
      page,
      customEditor,
    }) => {
      const { host, destroy, undo, setEnabled } = customEditor;
      const insertion = host.locator(INSERTION);
      // Which of the document's adopted sheets hold the instance's rules for its custom markers.
      const getAdoptedSheets = () =>
        page.evaluate(() =>
          document.adoptedStyleSheets.map((sheet) =>
            [...sheet.cssRules].some((rule) => rule.cssText.includes("custom-insert")),
          ),
        );
      await placeCaret(host, "end");
      await host.pressSequentially("ab");
      await expect(insertion).toHaveCSS("white-space", "pre-wrap");
      await expect(insertion).toHaveCSS("background-color", INSERTION_BACKGROUND);
      const adopted = await getAdoptedSheets();
      expect(adopted).toContain(true);

      await destroy();
      await expect(host).not.toHaveAttribute("contenteditable");
      // Only the demo editor's sheets remain, and its default stylesheet still highlights the markers.
      expect(await getAdoptedSheets()).toEqual(Array(adopted.length - 2).fill(false));
      expect(await undo()).toBe(false);

      // A destroyed instance stays inert, while the changes remain in the content.
      await setEnabled(true);
      await expect(host).not.toHaveAttribute("contenteditable");
      await expect(insertion).toHaveText("ab");
    });

    test("it allows one instance per host until it is destroyed", async ({
      page,
      customEditor,
    }) => {
      const { host, destroy } = customEditor;
      const attach = () =>
        page.evaluate(
          async (options) => {
            const source = "/src/InlineChangeEditor.ts";
            const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(
              source
            );
            try {
              new InlineChangeEditor("#custom-editor", options);
              return "attached";
            } catch (error) {
              return error instanceof Error ? error.message : String(error);
            }
          },
          { ...CUSTOM_ICE_CONFIG, user: SECOND_USER },
        );

      expect(await attach()).toBe("An InlineChangeEditor is already attached to this element");
      await destroy();
      expect(await attach()).toBe("attached");

      // Only the new instance tracks the typing, as its own author.
      await placeCaret(host, "end");
      await host.pressSequentially("ab");
      const insertion = host.locator(INSERTION);
      await expect(insertion).toHaveText("ab");
      await expect(insertion).toHaveAttribute("data-user-id", SECOND_USER.id);
    });

    test("it restores a preset contenteditable value when destroyed", async ({ page }) => {
      const states = await page.evaluate(async () => {
        const source = "/src/InlineChangeEditor.ts";
        const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(source);
        const host = document.createElement("div");
        host.contentEditable = "false";
        document.body.append(host);
        const editor = new InlineChangeEditor(host);
        const attached = host.getAttribute("contenteditable");
        editor.destroy();
        editor.destroy();
        return [attached, host.getAttribute("contenteditable")];
      });

      expect(states).toEqual(["true", "false"]);
    });

    test("it isolates events, display state, and history between editor hosts", async ({
      page,
      editor,
      paragraph,
      customEditor,
    }) => {
      const targets = await page.evaluateHandle(() => {
        const result: string[] = [];
        document.body.addEventListener("ice-change", (event) => {
          if (event.target instanceof HTMLElement) {
            result.push(event.target.id);
          }
        });
        return result;
      });

      await placeCaret(paragraph, "end");
      await editor.press("x");
      await placeCaret(customEditor.host, "end");
      await customEditor.host.press("y");

      const demoInsertion = editor.locator("ins[data-change-id]");
      const customInsertion = customEditor.host.locator(INSERTION);
      await expect(demoInsertion).toHaveText("x");
      await expect(customInsertion).toHaveText("y");
      expect(await targets.jsonValue()).toEqual(["editor", "custom-editor"]);

      await customEditor.setShowChanges(false);
      await expect(customInsertion).toHaveCSS("background-color", TRANSPARENT_BACKGROUND);
      await expect(demoInsertion).toHaveCSS("background-color", INSERTION_BACKGROUND);

      expect(await customEditor.undo()).toBe(true);
      await expect(customEditor.host).toHaveText("start");
      await expect(demoInsertion).toHaveText("x");
      expect(await targets.jsonValue()).toEqual(["editor", "custom-editor", "custom-editor"]);
    });
  });

  test.describe("change resolution", () => {
    test("it lists accepts and rejects tracked changes", async ({ page }) => {
      const result = await page.evaluate(async () => {
        const source = "/src/InlineChangeEditor.ts";
        const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(source);
        const host = document.createElement("div");
        host.textContent = "start";
        document.body.append(host);
        const editor = new InlineChangeEditor(host);
        const range = document.createRange();
        range.selectNodeContents(host);
        range.collapse(false);
        document.getSelection()?.removeAllRanges();
        document.getSelection()?.addRange(range);
        editor.executeCommand("insertText", { data: "xy" });
        const inserted = editor.getChanges();
        editor.acceptChange(inserted[0].id);
        const accepted = host.textContent;
        editor.executeCommand("deleteContentBackward");
        const deleted = editor.getChanges();
        editor.rejectChange(deleted[0].id);
        return {
          inserted: inserted.map(({ type, text }) => ({ type, text })),
          accepted,
          restored: host.textContent,
        };
      });

      expect(result.inserted).toEqual([{ type: "ins", text: "xy" }]);
      expect(result.accepted).toBe("startxy");
      expect(result.restored).toBe("startxy");
    });

    test("rejecting a deletion restores formatting across inline elements", async ({ page }) => {
      const result = await page.evaluate(async () => {
        const source = "/src/InlineChangeEditor.ts";
        const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(source);
        const host = document.createElement("div");
        host.innerHTML = "<p><b>bold</b> and <i>italic</i></p>";
        document.body.append(host);
        const editor = new InlineChangeEditor(host);
        const paragraph = host.firstElementChild;
        const start = paragraph?.querySelector("b")?.firstChild;
        const end = paragraph?.querySelector("i")?.firstChild;
        if (!(start instanceof Text) || !(end instanceof Text)) {
          throw new Error("Expected formatted text nodes");
        }

        const range = document.createRange();
        range.setStart(start, 0);
        range.setEnd(end, end.length);
        const selection = document.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
        editor.executeCommand("deleteContent");
        const changes = editor.getChanges();
        const deleted = host.innerHTML;
        editor.rejectChange(changes[0].id);
        return { deleted, restored: host.innerHTML };
      });

      expect(result.deleted).toContain("<del");
      expect(result.restored).toBe("<p><b>bold</b> and <i>italic</i></p>");
    });

    test("it ignores unknown and repeated change resolutions without adding history", async ({
      page,
    }) => {
      const result = await page.evaluate(async () => {
        const source = "/src/InlineChangeEditor.ts";
        const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(source);
        const host = document.createElement("div");
        host.textContent = "start";
        document.body.append(host);
        const editor = new InlineChangeEditor(host);
        const range = document.createRange();
        range.selectNodeContents(host);
        range.collapse(false);
        document.getSelection()?.removeAllRanges();
        document.getSelection()?.addRange(range);
        editor.executeCommand("insertText", { data: "x" });
        const change = editor.getChanges()[0];
        if (!change) {
          throw new Error("Expected an insertion");
        }

        const unknown = [editor.acceptChange("missing"), editor.rejectChange("missing")];
        const undoAfterUnknown = editor.undo();
        const redoAfterUnknown = editor.redo();
        const accepted = [editor.acceptChange(change.id), editor.acceptChange(change.id)];
        const undoAccept = editor.undo();
        const rejected = [editor.rejectChange(change.id), editor.rejectChange(change.id)];
        const undoReject = editor.undo();

        return {
          unknown,
          undoAfterUnknown,
          redoAfterUnknown,
          accepted,
          undoAccept,
          rejected,
          undoReject,
          text: host.textContent,
          changes: editor.getChanges().map(({ type, text }) => ({ type, text })),
        };
      });

      expect(result).toEqual({
        unknown: [false, false],
        undoAfterUnknown: true,
        redoAfterUnknown: true,
        accepted: [true, false],
        undoAccept: true,
        rejected: [true, false],
        undoReject: true,
        text: "startx",
        changes: [{ type: "ins", text: "x" }],
      });
    });

    test("it finds the changes in a range or the selection and the ranges of their markers", async ({
      page,
    }) => {
      const result = await page.evaluate(async () => {
        const source = "/src/InlineChangeEditor.ts";
        const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(source);
        const host = document.createElement("div");
        host.innerHTML = [
          '<p>a<ins class="ice-insert" data-change-id="ins">new</ins>b',
          '<del class="ice-delete" data-change-id="del">old</del>c</p>',
          '<table><tbody><tr><td><del class="ice-delete" data-change-id="cells"',
          ' data-last-change-timestamp="2026-01-01T09:30:00.000Z">x</del></td>',
          '<td><del class="ice-delete" data-change-id="cells"',
          ' data-last-change-timestamp="2026-01-01T09:10:00.000Z">y</del></td></tr></tbody></table>',
        ].join("");
        const outside = document.createElement("p");
        document.body.append(host, outside);
        const editor = new InlineChangeEditor(host);
        const textIn = (selector: string) => {
          const text = host.querySelector(selector)?.firstChild;
          if (!(text instanceof Text)) {
            throw new Error(`Expected text in ${selector}`);
          }
          return text;
        };
        const changesAt = (
          startContainer: Node,
          startOffset: number,
          endContainer = startContainer,
          endOffset = startOffset,
        ) =>
          editor.getChangesAt(
            new StaticRange({ startContainer, startOffset, endContainer, endOffset }),
          );
        const idsAt = (...bounds: Parameters<typeof changesAt>) =>
          changesAt(...bounds).map(({ id }) => id);
        const inserted = textIn("ins");
        const deleted = textIn("p del");
        const paragraph = host.querySelector("p");
        if (!paragraph) {
          throw new Error("Expected a paragraph");
        }
        document.getSelection()?.collapse(deleted, 1);

        return {
          caret: idsAt(inserted, 1),
          innerEdge: idsAt(inserted, 3),
          outerEdge: idsAt(paragraph, 1),
          span: idsAt(inserted, 1, deleted, 1),
          selection: editor.getChangesAt().map(({ id }) => id),
          outside: idsAt(outside, 0),
          cells: changesAt(textIn("td del"), 0).map(({ id, text, lastUpdatedAt }) => ({
            id,
            text,
            lastUpdatedAt,
          })),
          cellRanges: editor.getChangeRanges("cells").map((range) => range.toString()),
          unknownRanges: editor.getChangeRanges("missing"),
        };
      });

      expect(result).toEqual({
        caret: ["ins"],
        innerEdge: ["ins"],
        outerEdge: [],
        span: ["ins", "del"],
        selection: ["del"],
        outside: [],
        // A change split across cells is complete and reports its latest edit.
        cells: [{ id: "cells", text: "xy", lastUpdatedAt: "2026-01-01T09:30:00.000Z" }],
        cellRanges: ["x", "y"],
        unknownRanges: [],
      });
    });

    for (const state of ["attached", "detached"]) {
      test(`it exports accepted and rejected content without editing the ${state} host`, async ({
        page,
      }) => {
        const result = await page.evaluate(async (attach) => {
          const source = "/src/InlineChangeEditor.ts";
          const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(
            source
          );
          const host = document.createElement("div");
          host.innerHTML = [
            '<p>a<ins class="ice-insert" data-change-id="ins">new</ins>b',
            '<del class="ice-delete" data-change-id="del">old</del>c</p>',
            '<ul><li><del class="ice-delete" data-change-id="removed">gone</del></li></ul>',
            '<ol><li><ins class="ice-insert" data-change-id="added">added</ins></li></ol>',
          ].join("");
          if (attach) {
            document.body.append(host);
          }
          const editor = new InlineChangeEditor(host);
          const events: string[] = [];
          host.addEventListener("ice-change", (event) => events.push(event.detail.inputType));
          const before = host.innerHTML;
          const accepted = editor.getAcceptedContent();
          const rejected = editor.getRejectedContent();
          const afterExport = {
            isUnchanged: host.innerHTML === before,
            changes: editor.getChanges().length,
            canUndo: editor.canUndo(),
            events: [...events],
          };
          editor.acceptAll();
          const afterAccept = host.innerHTML;
          editor.undo();
          editor.rejectAll();

          return { accepted, rejected, afterExport, afterAccept, afterReject: host.innerHTML };
        }, state === "attached");

        expect(result.afterExport).toEqual({
          isUnchanged: true,
          changes: 4,
          canUndo: false,
          events: [],
        });
        expect(result.accepted).toBe("<p>anewbc</p><ol><li>added</li></ol>");
        expect(result.rejected).toBe("<p>aboldc</p><ul><li>gone</li></ul>");
        expect(result.afterAccept).toBe(result.accepted);
        expect(result.afterReject).toBe(result.rejected);
      });
    }
  });
});
