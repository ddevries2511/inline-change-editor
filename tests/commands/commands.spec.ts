import { test } from "@fixtures/editor";
import { markerSelector } from "@helpers/changes";
import { setInitialText } from "@helpers/nativeInput";
import { expectCaretAt, placeCaret } from "@helpers/selection";
import { CUSTOM_ICE_CONFIG } from "@mocks";
import { expect, type Locator } from "@playwright/test";

const INSERTION = markerSelector("ins", CUSTOM_ICE_CONFIG.markers);
const DELETION = markerSelector("del", CUSTOM_ICE_CONFIG.markers);

/**
 * Dispatches a cancelable `ice-command-request` for offsets in the host's first text node.
 *
 * @returns Whether the editor applied the command and canceled the event.
 */
async function commandAt(host: Locator, command: string, start: number, end = start) {
  return host.evaluate(
    (element, [name, startOffset, endOffset]) => {
      const text = element.firstChild;
      if (!(text instanceof Text)) {
        throw new Error("Expected leading text");
      }
      const range = new StaticRange({
        startContainer: text,
        startOffset,
        endContainer: text,
        endOffset,
      });
      const request = new CustomEvent("ice-command-request", {
        detail: { command: name, range },
        cancelable: true,
      });
      return !element.dispatchEvent(request);
    },
    [command, start, end] as const,
  );
}

test.describe("command behavior", () => {
  test.describe("editing through commands", () => {
    test("it tracks inserted text and sanitized markup and announces each command once", async ({
      customEditor,
    }) => {
      const { host, executeCommand } = customEditor;
      const events = await host.evaluateHandle((element) => {
        const log: string[] = [];
        const { body } = element.ownerDocument;
        // The editor applies commands itself, so only `ice-change` announces them.
        body.addEventListener("input", () => log.push("input"));
        body.addEventListener("ice-change", (event) =>
          log.push(`change ${event.detail.inputType}`),
        );
        return log;
      });
      await placeCaret(host, "end");

      expect(await executeCommand("insertText", { data: "a" })).toBe(true);
      expect(await executeCommand("insertText", { data: "b" })).toBe(true);
      expect(
        await executeCommand("insertHTML", {
          data: '<b onclick="alert(1)">c</b><script>x()</script>',
        }),
      ).toBe(true);

      const insertion = host.locator(INSERTION);
      const bold = insertion.locator("b");
      // The commands extend one insertion at the caret, keeping only the safe formatting.
      await expect(insertion).toHaveText(["abc"]);
      await expect(bold).toHaveText("c");
      await expect(host.locator("[onclick], script")).toHaveCount(0);
      await expectCaretAt(host, "startabc".length);
      expect(await events.jsonValue()).toEqual([
        "change insertText",
        "change insertText",
        "change insertHTML",
      ]);

      // Consecutive text at the caret is one undo step, like typing; the markup is another.
      expect(await executeCommand("historyUndo")).toBe(true);
      await expect(host).toHaveText("startab");
      expect(await executeCommand("historyUndo")).toBe(true);
      await expect(host).toHaveText("start");
      await expect(insertion).toHaveCount(0);
    });

    test("it deletes a range without moving the selection or joining the typing run", async ({
      customEditor,
    }) => {
      const { host } = customEditor;
      await placeCaret(host, "end");
      await host.pressSequentially("xy");

      expect(await commandAt(host, "deleteContent", 0, "st".length)).toBe(true);
      const deletion = host.locator(DELETION);
      const insertion = host.locator(INSERTION);
      await expect(deletion).toHaveText("st");
      await expectCaretAt(host, "startxy".length);

      await host.pressSequentially("z");
      await expect(insertion).toHaveText("xyz");

      // The command separates the typing before and after it into their own undo steps.
      await host.press("ControlOrMeta+Z");
      await expect(insertion).toHaveText("xy");
      await expect(deletion).toHaveText("st");
      await host.press("ControlOrMeta+Z");
      await expect(deletion).toHaveCount(0);
      await expect(insertion).toHaveText("xy");
    });
  });

  test.describe("deletion range measurement", () => {
    test("it measures directional deletions from the caret like the matching keys", async ({
      customEditor,
    }) => {
      const { host, executeCommand } = customEditor;
      await setInitialText(host, "alpha beta");
      await placeCaret(host, "end");

      expect(await executeCommand("deleteWordBackward")).toBe(true);
      const deletion = host.locator(DELETION);
      await expect(deletion).toHaveText("beta");
      await expectCaretAt(host, "alpha ".length);

      // Only deleted content follows the caret, so there is nothing left to delete.
      expect(await executeCommand("deleteContentForward")).toBe(false);
      await expect(deletion).toHaveText("beta");
    });

    test("it measures from a range while the selection stays in another editor", async ({
      paragraph,
      customEditor,
    }) => {
      const { host } = customEditor;
      const deletion = host.locator(DELETION);
      await setInitialText(host, "alpha beta");
      await placeCaret(paragraph, "pa".length);

      expect(await commandAt(host, "deleteWordBackward", "alpha beta".length)).toBe(true);
      await expect(deletion).toHaveText("beta");
      await expectCaretAt(paragraph, "pa".length);
    });
  });

  test.describe("paused tracking and command outcomes", () => {
    test("it accepts command requests but not legacy aliases and removes the listener on destroy", async ({
      page,
    }) => {
      const result = await page.evaluate(async () => {
        const source = "/src/InlineChangeEditor.ts";
        const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(source);
        const host = document.createElement("div");
        host.textContent = "start";
        document.body.append(host);
        const editor = new InlineChangeEditor(host);
        const log: string[] = [];
        host.addEventListener("ice-change", (event) => log.push(event.detail.inputType));
        const range = () => {
          const target = document.createRange();
          target.selectNodeContents(host);
          target.collapse(false);
          return target;
        };
        const execute = editor.executeCommand("insertText", { data: "a", range: range() });
        const hasLegacyExecute = "execCommand" in editor;
        const request = (name: "ice-command-request" | "ice-command", data: string) => {
          const event = new CustomEvent(name, {
            detail: { command: "insertText", data, range: range() },
            cancelable: true,
          });
          return !host.dispatchEvent(event);
        };
        const requested = request("ice-command-request", "b");
        const legacyRequested = request("ice-command", "ignored");
        const canceled = new CustomEvent("ice-command-request", {
          detail: { command: "insertText", data: "ignored", range: range() },
          cancelable: true,
        });
        canceled.preventDefault();
        host.dispatchEvent(canceled);
        const text = host.textContent;
        editor.destroy();
        const afterDestroy = [
          editor.executeCommand("insertText", { data: "ignored", range: range() }),
          request("ice-command-request", "ignored"),
        ];
        return { execute, hasLegacyExecute, requested, legacyRequested, text, log, afterDestroy };
      });

      expect(result).toEqual({
        execute: true,
        hasLegacyExecute: false,
        requested: true,
        legacyRequested: false,
        text: "startab",
        log: ["insertText", "insertText"],
        afterDestroy: [false, false],
      });
    });

    test("it ignores edits while tracking is paused but still undoes and redoes", async ({
      customEditor,
    }) => {
      const { host, executeCommand, setEnabled } = customEditor;
      await placeCaret(host, "end");
      expect(await executeCommand("insertText", { data: "ab" })).toBe(true);
      await setEnabled(false);

      expect(await executeCommand("insertText", { data: "x" })).toBe(false);
      expect(await executeCommand("deleteContentBackward")).toBe(false);
      expect(
        await host.evaluate(
          (element) =>
            !element.dispatchEvent(
              new CustomEvent("ice-command-request", {
                detail: { command: "insertText", data: "x" },
                cancelable: true,
              }),
            ),
        ),
      ).toBe(false);
      await expect(host).toHaveText("startab");

      expect(await executeCommand("historyUndo")).toBe(true);
      await expect(host).toHaveText("start");
      expect(await executeCommand("historyRedo")).toBe(true);
      await expect(host.locator(INSERTION)).toHaveText("ab");
    });

    test("it reports through ice-command-request events whether a command applied", async ({
      customEditor,
    }) => {
      const { host } = customEditor;
      await placeCaret(host, "end");

      const results = await host.evaluate((element) => {
        const dataTransfer = new DataTransfer();
        dataTransfer.setData("text/html", "<i>pasted</i>");
        dataTransfer.setData("text/plain", "pasted");
        const request = (detail?: object) =>
          !element.dispatchEvent(
            new CustomEvent("ice-command-request", { detail, cancelable: true }),
          );
        return [
          request({ command: "insertFromPaste", dataTransfer }),
          request({ command: "insertText" }),
          request({ command: "formatBold" }),
          request(),
        ];
      });

      // Only the paste applied; a missing payload, an unknown command or no detail is ignored.
      expect(results).toEqual([true, false, false, false]);
      await expect(host.locator(INSERTION).locator("i")).toHaveText("pasted");
    });
  });
});
