# Inline Change Editor

An in-browser tracked-change editor for `contenteditable` elements. Insertions and deletions
remain in the document as attributed, timestamped markers, while the browser continues to handle
native editing wherever possible.

## Live Demo

Try the [live demo](https://ddevries2511.github.io/inline-change-editor/).

## Features

- Track typing, deletion, paste, cut, drop, IME composition and autocorrect.
- Attribute every change to an author and preserve creation/update timestamps.
- Accept or reject individual changes or the complete document.
- Hide tracked changes for a clean read view without modifying the underlying markup.
- Undo and redo native edits, commands and change resolutions through one history.
- Inspect changes at the caret or in a range.
- Paste sanitized inline HTML, media and flattened table content.
- Copy text without deleted content.
- Support open and closed shadow roots when the browser exposes composed selection ranges.
- Customize marker tags, CSS classes and accessible descriptions.

## Installation

Install the published package from npm:

```bash
pnpm add inline-change-editor
```

Each GitHub Release also includes an installable `inline-change-editor-<version>.tgz` package
archive and a ZIP of the raw built files (`dist/`) in its **Assets** section. To install from a
release archive, download the `.tgz` and replace `VERSION` with the archive's version:

```bash
pnpm add ./inline-change-editor-VERSION.tgz
```

Releases are built when a GitHub Release is published. Its tag must match the package version
(for example, `v1.2.3` for version `1.2.3`). The workflow attaches both archives to the release and
publishes the package to npm. Before the first release, configure **Trusted Publisher** in the npm
package settings to use GitHub Actions, this repository, and the workflow filename `release.yml`.
Allow direct `npm publish`; the workflow uses OIDC and does not need an npm token secret.

You can also build it locally and consume it through a local path or workspace:

```bash
nvm use
pnpm i
pnpm build
```

Then import the library and its stylesheet:

```ts
import { InlineChangeEditor } from "inline-change-editor";
import "inline-change-editor/style.css";
```

## Quick start

```html
<article id="editor" role="textbox" aria-label="Document editor" aria-multiline="true">
  Hello world
</article>
```

```ts
const editor = new InlineChangeEditor("#editor", {
  user: { id: "ada", name: "Ada" },
  changes: {
    allowEditingOtherUsersChanges: false,
  },
});
```

The host receives `contenteditable="true"` and is made editable by the instance. Calling
`destroy()` removes the instance's listeners and styles and restores the host's original
`contenteditable` attribute.

## How it behaves

For a "Hello world" selection in which `world` is replaced by `there`, the document contains
both removal and insertion markers:

```html
Hello
<del
  class="ice-delete"
  data-change-id="…"
  data-user-id="ada"
  data-user-name="Ada"
  data-timestamp="2026-12-27T18:49:10.691Z"
  data-last-change-timestamp="2026-12-27T18:49:10.691Z"
  >world</del
><ins
  class="ice-insert"
  data-change-id="…"
  data-user-id="ada"
  data-user-name="Ada"
  data-timestamp="2026-12-27T18:49:10.691Z"
  data-last-change-timestamp="2026-12-27T18:49:10.691Z"
  >there</ins
>
```

`data-timestamp` identifies when the change was created.
`data-last-change-timestamp` is updated when a change is edited. Markers split across table
cells or block boundaries share a stable `data-change-id`.

Formatting, lists and paragraph splitting are not tracked. Native paragraph joins create a
deletion marker at the boundary so rejection can restore the removed block.

## Configuration

The constructor merges nested configuration over defaults. Nested objects are copied; the
`formatMarkerDescription` callback is retained by reference.

| Option                                  | Type                               | Default                                    | Description                                                                                                    |
| --------------------------------------- | ---------------------------------- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `tracking.enabled`                      | `boolean`                          | `true`                                     | Whether tracking starts enabled. The host remains editable.                                                    |
| `display.showChanges`                   | `boolean`                          | `true`                                     | Whether markers start visible.                                                                                 |
| `display.showBlockMarkers`              | `boolean`                          | `true`                                     | Whether empty block-boundary deletions show a pilcrow.                                                         |
| `display.differentialColors`            | `boolean`                          | `true`                                     | Use a distinct default palette for each author; `false` uses shared green/red colors.                          |
| `changes.cleanupEmptyShells`            | `boolean`                          | `true`                                     | Remove empty structural wrappers when resolving changes.                                                       |
| `changes.allowEditingOtherUsersChanges` | `boolean`                          | `true`                                     | Allow edits that touch another user's insertion.                                                               |
| `user`                                  | `{ id, name }`                     | `{ id: "user1", name: "User 1" }`          | Author of subsequent changes.                                                                                  |
| `formatMarkerDescription`               | `MarkerDescriptionFormatter`       | English default                            | Creates marker `title` and `aria-label` text.                                                                  |
| `markers.tags`                          | `{ ins?, del? }`                   | `{ ins: "ins", del: "del" }`               | Insertion and deletion tag names.                                                                              |
| `markers.classes`                       | `{ ins?, del? }`                   | `{ ins: "ice-insert", del: "ice-delete" }` | Space-separated marker classes.                                                                                |
| `styles`                                | `Record<string, UserMarkerStyles>` | `{}`                                       | Author-specific insertion and deletion colors and media filters; these overrides apply in either palette mode. |

```ts
const editor = new InlineChangeEditor("#editor", {
  tracking: { enabled: true },
  display: { showChanges: true, showBlockMarkers: true, differentialColors: true },
  changes: {
    cleanupEmptyShells: true,
    allowEditingOtherUsersChanges: false,
  },
  user: { id: "ada", name: "Ada Lovelace" },
  markers: {
    tags: { ins: "ins", del: "del" },
    classes: { ins: "ice-insert", del: "ice-delete" },
  },
  styles: {
    ada: {
      ins: { backgroundColor: "rgba(128, 90, 213, 0.25)" },
      del: { backgroundColor: "rgba(220, 38, 38, 0.25)" },
    },
  },
});
```

Set `display.differentialColors: false` to use the shared green insertion and red deletion colors.
Explicit entries in `styles` still override the default colors.

Custom marker tag names are validated at construction. The markers must be distinguishable:
they cannot use the same tag unless their class lists differ.

`formatMarkerDescription` receives `type`, `author`, `lastUpdatedAt`, `text` and optional
`blockTag`; it must return a non-empty label.

```ts
const editor = new InlineChangeEditor("#editor", {
  formatMarkerDescription: ({ type, author, lastUpdatedAt, blockTag }) => {
    const action = type === "ins" ? "Insertion" : "Deletion";
    const content = blockTag ? "block break" : "content";
    return `${action}: ${content}. By ${author}; updated ${lastUpdatedAt}`;
  },
});
```

## Failure handling

Invalid targets, marker configurations and marker-description results are reported with errors.
If initialization fails after setup begins, the host's original attributes and instance ownership
are restored so construction can be retried. Synchronous library-managed edits roll back their
partial DOM changes if an operation throws, then rethrow the original error. If rollback also
fails, an `AggregateError` is thrown and undo history is cleared because it can no longer be
trusted.

## Methods

| Method                                                                | Description                                                                       |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `executeCommand(command, options?)`                                   | Applies an edit or history command and reports whether content changed.           |
| `setEnabled(enabled)` / `toggleEnabled(force?)`                       | Pause or resume tracking.                                                         |
| `setShowChanges(show)` / `toggleShowChanges(force?)`                  | Show or hide changes.                                                             |
| `setShowBlockMarkers(show)` / `toggleShowBlockMarkers(force?)`        | Show or hide block-boundary pilcrows.                                             |
| `setDifferentialColors(enabled)`                                      | Enable or disable the default per-author marker color palette.                    |
| `setCleanupEmptyShells(cleanup)` / `toggleCleanupEmptyShells(force?)` | Configure structural cleanup.                                                     |
| `setAllowEditingOtherUsersChanges(allow)`                             | Permit or prevent edits touching another author's insertion.                      |
| `toggleAllowEditingOtherUsersChanges(force?)`                         | Toggle edit permissions.                                                          |
| `setUser(user)`                                                       | Set the author of subsequent changes.                                             |
| `getChanges()` / `listChanges()`                                      | List stable changes with author, timestamps and text.                             |
| `getChangesAt(range?)`                                                | List complete changes at a range or the selection.                                |
| `getChangeRanges(id)`                                                 | Get a range for each marker in a change.                                          |
| `canEditRange(range?)`                                                | Check edit permission for a range or the selection.                               |
| `acceptChange(id)` / `rejectChange(id)`                               | Resolve one change in the undo history.                                           |
| `acceptAll()` / `rejectAll()`                                         | Resolve every change.                                                             |
| `getAcceptedContent()` / `getRejectedContent()`                       | Resolve a copy without changing the live document or history.                     |
| `setContentReplaced()` / `notifyContentReplaced()`                    | Clear history and describe markers after caller-owned whole-document replacement. |
| `undo()` / `redo()`                                                   | Apply one shared history step.                                                    |
| `canUndo()` / `canRedo()`                                             | Check whether a history step is available.                                        |
| `getOption(name)`                                                     | Return a copy of one resolved option group or the description callback.           |
| `destroy()`                                                           | Detach listeners and styles; keep the tracked content in place.                   |

## Commands

`executeCommand()` uses the same paths as matching browser input:

```ts
editor.executeCommand("insertText", { data: "Hello" });
editor.executeCommand("insertHTML", { data: "<b>bold</b>" });
editor.executeCommand("deleteWordBackward");
editor.executeCommand("deleteContent", { range });
```

| Command                          | Payload          | Behavior                                                 |
| -------------------------------- | ---------------- | -------------------------------------------------------- |
| `insertText`                     | `data`           | Insert plain text at the selection or target range.      |
| `insertHTML`                     | `data`           | Insert sanitized rich markup.                            |
| `insertFromPaste`                | `dataTransfer`   | Insert plain text or sanitized inline HTML like a paste. |
| `deleteContent`                  | optional `range` | Delete the selection or range.                           |
| `deleteContentBackward/Forward`  | optional `range` | Delete a character.                                      |
| `deleteWordBackward/Forward`     | optional `range` | Delete a word.                                           |
| `deleteSoftLineBackward/Forward` | optional `range` | Delete to a visual-line boundary.                        |
| `deleteHardLineBackward/Forward` | optional `range` | Delete to a paragraph boundary.                          |
| `historyUndo` / `historyRedo`    | none             | Apply shared history.                                    |

A command range is a `Range` or `StaticRange` inside the host. Supplying a range leaves the
current selection in place. Consecutive caret typing is grouped like native typing; range-based
edits get separate history steps.

Code that only has the host can request a command through a cancelable custom event:

```ts
const applied = !host.dispatchEvent(
  new CustomEvent("ice-command-request", {
    cancelable: true,
    detail: { command: "insertText", data: "Hello" },
  }),
);
```

## Events

The host dispatches `ice-change` after a recorded edit, undo or redo:

```ts
host.addEventListener("ice-change", (event) => {
  console.log(event.detail.inputType);
});
```

Listen to `ice-change` instead of `input` for paste, cut, deletion, command and undo operations:
they are applied by the editor and may not produce a native `input` event.

The host dispatches `ice-option-change` after an option setter or toggle changes a value:

```ts
host.addEventListener("ice-option-change", (event) => {
  console.log(event.detail.option, editor.getOption(event.detail.option));
});
```

Both events bubble and cross shadow boundaries. `ice-change` and `ice-option-change` cannot
be canceled.

## Showing, listing and resolving changes

Hiding changes is a view-only operation:

```ts
editor.setShowChanges(false);
editor.toggleShowChanges(); // Show changes and return true
editor.setShowBlockMarkers(true);
```

When hidden, deletions disappear and insertions lose their highlights. Editing, undo and redo
continue normally. `style.css` adds hiding rules for the default marker classes. Custom marker
styles need matching rules under `[data-ice-hide-changes]`.

Inspect and resolve changes by stable ID:

```ts
const changes = editor.getChanges();

for (const change of changes) {
  if (change.type === "ins") {
    editor.acceptChange(change.id);
  } else {
    editor.rejectChange(change.id);
  }
}

editor.acceptAll();
editor.rejectAll();

const [changeAtCaret] = editor.getChangesAt();
const ranges = changeAtCaret ? editor.getChangeRanges(changeAtCaret.id) : [];
```

`getAcceptedContent()` and `getRejectedContent()` resolve an inert copy. They do not change the
live DOM or history and remain available after `destroy()`.

## Styling

Default insertions use a green highlight and deletions use a red highlight. Media inside markers
receives a corresponding filter. The library installs styles with zero specificity so application
CSS can override them.

```css
.ice-insert {
  background: #e6ffec;
}

.ice-delete {
  background: #ffebe9;
}

.ice-insert :is(img, video, audio),
.ice-delete :is(img, video, audio) {
  filter: none;
}

[data-ice-hide-changes] .ice-insert {
  background: none;
}
```

Insertion markers use `white-space: pre-wrap` for typed spaces. Import the standalone stylesheet
outside an editor or place it inside the shadow root.

## Security and Trusted Types

The library does not write raw strings to HTML sinks (`innerHTML`, `outerHTML`,
`insertAdjacentHTML`, or `document.write`). Pasted and inserted HTML passes through DOMPurify, and
attributes restored when rejecting a joined block are checked with `DOMPurify.isValidAttribute()`.

If your application enforces Content Security Policy Trusted Types, allow DOMPurify's policy name:

```http
Content-Security-Policy: require-trusted-types-for 'script'; trusted-types dompurify;
```

DOMPurify stays the default cross-browser sanitizer until the native Sanitizer API
(`Document.parseHTML()`) is supported across all target browsers.

## Browser support

Validated with Playwright in Chromium, Firefox and WebKit. The implementation relies on
`beforeinput`, `getTargetRanges()`, `Intl.Segmenter`, `Selection.modify()` and constructable
stylesheets. `Selection.getComposedRanges()` improves shadow-root support where available.

## Development

The Node version is pinned in [`.nvmrc`](.nvmrc) and pnpm is pinned in
[`package.json`](package.json).

```bash
nvm use
pnpm i
pnpm dev
```

The demo runs at `http://localhost:5173`.

| Script              | Description                                         |
| ------------------- | --------------------------------------------------- |
| `pnpm dev`          | Start the demo.                                     |
| `pnpm test`         | Run Playwright across Chromium, Firefox and WebKit. |
| `pnpm build`        | Type-check and build the library into `dist/`.      |
| `pnpm build:demo`   | Build the demo into `dist-demo/`.                   |
| `pnpm preview`      | Serve the demo build.                               |
| `pnpm typecheck`    | Type-check source, demo, tests and configuration.   |
| `pnpm lint:check`   | Run oxlint without fixes.                           |
| `pnpm format:check` | Check oxfmt formatting.                             |
| `pnpm pre-commit`   | Run lint, type-check and format checks.             |

See [Developer documentation](docs/DEVELOPMENT.md) for initialization, event routing,
native-edit replay, history, marker resolution, paste, shadow DOM and testing architecture.

## Future developments

### TinyMCE 7+ integration

- [ ] Implement and test plugin registration, initialization, and teardown.
- [ ] Add real-browser integration tests for classic iframe and inline modes, including editing,
      selection, change resolution, content replacement, undo/redo, and teardown.
- [ ] Investigate and address cross-realm DOM compatibility in classic iframe mode.
- [ ] Decide how TinyMCE's undo manager and the library's history will be coordinated.
- [ ] Verify marker tags, authorship, timestamps, IDs, and block-join metadata survive TinyMCE
      content filtering and serialization round trips.
- [ ] Assess selection/bookmark handling and tracking limitations for formatting and list commands.
- [ ] Reassess additional API needs based on integration tests.

## Licence

This project is licensed under the [MIT License](LICENSE).
