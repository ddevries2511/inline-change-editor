# Developer documentation

This guide describes the implementation and lifecycle of Inline Change Editor. It complements
the public API in [the README](../README.md).

## Runtime model

An `InlineChangeEditor` owns one `HTMLElement` as the editing host. A small `WeakSet` prevents
a second live instance from attaching to the same host.

The implementation separates concerns:

```text
src/
  InlineChangeEditor.ts  Instance lifecycle and input-event routing
  input/                 Event and command classification, native diff and replay
  history/               Mutation-based undo/redo history
  changes/               Markers, insertion/deletion operations and resolution
  clipboard/             Copy text and paste sanitization
  dom/                   Selection, mutation and DOM helpers
  types/                 Public and internal data shapes
```

Imports generally flow downward through that layout. `InlineChangeEditor` coordinates domain
modules; domain modules receive a `MarkerContext` or `ChangeManagementContext` containing the
host and resolved configuration.

## Initialization

`new InlineChangeEditor(target, config)` performs these steps:

1. Resolve an element from a selector or use the supplied `HTMLElement`.
2. Reject a host that already has an active instance.
3. Merge default and caller configuration. Nested objects are copied.
4. Validate custom marker tags and verify that insertion and deletion markers are distinct.
5. Describe existing markers by adding `title`, `aria-label` and the style attributes.
6. Mark the host editable and register its original `contenteditable` for later restoration.
7. Adopt the default stylesheet, the built-in marker rules and the configured stylesheets in the
   host's shadow root or document.
8. Reflect display options and create the shared edit recorder.
9. Register keyboard, input, composition, drag, clipboard and command listeners.

Every listener is associated with the instance's `AbortController`. `destroy()` aborts that
controller, disconnects the mutation observer and clears history. The marker elements and
their data remain in the DOM. Constructor setup is guarded so a failure releases any host claim,
listeners, observer or adopted stylesheets and restores the host attributes.

## Configuration and options

Resolved configuration contains `tracking`, `display`, `changes`, `user`,
`formatMarkerDescription`, `markers` and `stylesheets`. Setters update one group and dispatch
`ice-option-change` only when a value actually changes. `getOption()` returns copies, except for
the callback and the frozen `stylesheets` list: `structuredClone()` can't copy a `CSSStyleSheet`.

Configuration changes do not rewrite existing marker content. `setUser()` changes future
authorship. `setEnabled()` changes whether future edits are tracked. Existing markers keep their
stored author and timestamps. `setShowChanges()` changes CSS only and does not affect history.

## Event lifecycle

Native editing enters through `beforeinput`, `input`, composition events and keyboard shortcuts.
The editor must decide whether to cancel and apply an edit itself or let the browser mutate the
DOM and replay that mutation as tracked changes.

### Direct input

Direct input is cancelable, known input that can be reproduced safely. The following operations
use this path:

- Paste and rich-paste/drop
- Deletion
- Plain-text or HTML commands
- Replacements of selected content

The flow is:

```text
beforeinput
  -> classify inputType and payload
  -> resolve the live selection or getTargetRanges()
  -> check edit permission
  -> create or sanitize insertion content
  -> delete tracked content
  -> insert content inside tracked markers
  -> record one history step
  -> dispatch ice-change
```

Synchronous edits run as mutation transactions. If an operation throws after changing the DOM,
the recorder reverses its captured mutations and restores the selection before rethrowing. If that
rollback fails, history is cleared and both errors are surfaced in an `AggregateError`.

Paste HTML passes through DOMPurify via `sanitizeClipboardHtml()` in `src/clipboard/paste.ts`,
which serves as the single adapter boundary for a future native `Document.parseHTML()` branch once
Safari supports the Sanitizer API (remembering to include `html`, `head`, and `body` in any custom
allowlist and keep `ALLOW_ARIA_ATTR: false`, `ALLOW_DATA_ATTR: false`, and disallowed-subtree
removal). Unsupported blocks and structural elements are normalized, inline formatting/media are
retained, blocks and table rows become lines, and table cells become tab-separated text. Plain text
is used when rich HTML has no supported inline markup. The library avoids raw-string HTML sinks so
hosts enforcing Trusted Types only need to allow the `dompurify` policy name.

Cut and copy bypass a native copy for live selection text. Deleted content is omitted.

### Native input

Typing at a caret, IME composition, autocorrect and drag/drop are intentionally left to the
browser. The mutation observer collects the resulting DOM records. On `input`, the editor:

1. Collects mutations queued before and by the input event.
2. Finds the affected content root.
3. Captures text before and after the browser edit.
4. Builds grapheme-safe text changes with `fast-diff`.
5. Restores the pre-edit DOM.
6. Applies the changes from right to left through the tracked insertion/deletion engine.
7. Records the replay as one history step.
8. Restores the live caret.

The replay can be bypassed when text was typed directly into the same author's insertion:
the browser update is adopted in place and the insertion metadata is refreshed.

Typing on an empty last line replaces the placeholder `<br>` that kept the line open. The replay
keeps that break and inserts the text before it, so the text stays on the new line and the break
is not tracked as deleted.

Non-cancelable native text/deletion input is normally replayed if its browser edit differs
from tracked markup. This is a browser compatibility measure, not an application mutation
signal.

### IME composition

`compositionstart` records that an edit is in progress and enables composition-specific handling.
While composing:

- Undo/redo and unrelated commands are ignored.
- Native mutations remain available for diff/replay.
- A composition beginning inside another user's insertion is blocked when editing foreign
  insertions is disabled.
- `compositionend` releases the batch and processes the final result.

The mutation observer keeps intermediate candidates as part of the final edit instead of
recording each candidate as a separate history step.

### Drag and drop

Drag and drop are coordinated across multiple browser events:

1. `deleteByDrag` starts a drag batch.
2. The browser removes the source and, separately, resolves the insertion point.
3. `insertFromDrop` marks the boundary between source removal and insertion.
4. The resulting source and drop mutations are replayed as one edit.

If foreign edits are forbidden and the drop touches another author's insertion, the blocked
native edit is restored without entering the tracked history.

## Selection and ranges

Selection helpers prefer a live selection inside the host and can read the browser's
`getTargetRanges()` result for a native edit. Commands accept a caller-owned `Range` or
`StaticRange`.

Directional deletion uses `Selection.modify()` with character, word, line-boundary or
paragraph-boundary units. It skips adjacent deletion markers while measuring, because those
markers should not make already-deleted text harder to delete. The editor never joins table
cells; it declines block joins to the browser when they would be untracked and instead creates
a marker only for a native block-join case that can restore metadata.

Selection at a foreign insertion is restricted by `canEditRange()`. The range check is also used
inside direct and replayed edits, so a toolbar check and actual mutation use the same rule.

## Marker operations

Markers are recognized by tag and class configuration. Legacy data can omit IDs or author
metadata. For each change, grouping reads all elements whose `data-change-id` matches and
combines their text and latest timestamps.

A change marker stores:

```text
data-change-id
data-user-id
data-user-name
data-timestamp
data-last-change-timestamp
```

Block-boundary deletions may also store original block metadata:

```text
data-ice-block-tag
data-ice-block-attributes
data-ice-block-separator
```

Those attributes allow rejection of a native join to rebuild the original block and restore
its attributes.

A native paragraph split is tracked as an empty insertion with `data-ice-block-tag` set to the
new block's tag, placed at the end of the first block (before a trailing placeholder `<br>`). It
is added in the same history step as the split. Text typed next to it goes before it rather than
inside it, and it never merges with adjacent insertions. Deleting the current author's pending
split removes the marker instead of creating a block-boundary deletion. A non-splitting paragraph
edit, such as leaving a list, removes the current author's split markers that no longer precede a
block.

Insertion operations extend the current author's adjacent insertion when possible. Otherwise,
they split the current structure and create a marker. Deletion operations:

- remove content from the current author's insertion;
- mark text as deleted in another author's insertion;
- merge adjacent deletions from the same author/change context;
- preserve table structure.

## Change resolution

Accepting an insertion keeps its content and removes the insertion wrapper. Rejecting an
insertion removes it; rejecting a block-break insertion also joins the following block into its
block. Accepting a deletion removes it. Rejecting a deletion unwraps the deletion and restores
live text.

Resolution processes markers in reverse document order to keep nested ranges valid. One
`acceptAll()` or `rejectAll()` starts one history step.

If `cleanupEmptyShells` is enabled, resolution tracks structural ancestors of removed content
and removes only ancestor shells that have no live text, media or pending deletion. The cleanup
set includes figures, lists, quotes, preformatted blocks and sectioning elements. It never
removes an unrelated empty element or the editing host.

The resolution code also supports an inert copy for `getAcceptedContent()` and
`getRejectedContent()`. It clones the relevant DOM state and applies no history or events.

## History

`EditRecorder` owns a `MutationObserver` and a shared `EditHistory`.

### Beginning a step

An edit calls `begin()`:

1. Collect any previous pending mutations.
2. Save the selection before the edit.
3. Start collecting `MutationRecord` values.

At completion, `record()` adds the step:

1. Collect mutation records still queued by the observer.
2. Save the selection after the edit.
3. Compact redundant text/attribute mutations.
4. Merge only uninterrupted supported typing/deletion input.
5. Invalidate redo state.
6. Dispatch `ice-change` if the DOM changed.

Structural mutations retain original nodes for exact undo/redo. Text and attribute mutations
retain only the first value in a typing run to avoid quadratic history growth.

### Undo and redo

`apply()` moves the latest step between past and future stacks and reverses or reapplies its
`MutationRecord` values with `restoreMutations()`. The inverse operations are observed and
saved on the opposite step, while the original selection is restored around the operation.

`contentReplaced()` or `notifyContentReplaced()` clears history explicitly. Ordinary plugin,
annotation or highlighter mutations remain in the current edit batch only and do not clear
history.

## Change visibility

`setShowChanges(false)` adds `data-ice-hide-changes` to the host and calls a stylesheet
reflection function. Insertions become plain live text and deletions remain in the DOM but
are hidden. Empty block-break insertions and deletions are hidden too, and otherwise show a block
mark only when block markers are enabled. Visibility state is never an undo step.

Fully deleted containers are hidden with scoped CSS because removing them from the DOM would
change the document. Their live text/media state determines whether a container remains visible.
Partial deletions do not hide surrounding containers.

The built-in sheet hides deletions of the configured markers, and the default stylesheet removes
the insertion highlights. Application overrides must account for the host attribute because
library rules have zero specificity.

## Marker styles

`adoptMarkerStyles()` in `src/changes/styles.ts` adopts the default stylesheet before the sheets
already adopted in the scope, and appends one built-in sheet followed by the `stylesheets` option.
The default sheet therefore loses to every other adopted sheet at equal specificity, however many
instances share the scope. The built-in sheet holds the behavior rules that every configured
marker needs (`createBehaviorStyles()`): `white-space: pre-wrap` for insertions, hiding deletions,
and the generated rule for fully deleted containers. Everything about appearance lives in the
stylesheets.

The default stylesheet is `src/changes/markerStyles.css`. `styles.ts` imports it with Vite's
`?inline` suffix and parses it once per document into a shared sheet; the build plugin in
`vite.config.ts` copies the file to `dist/style.css`. It repeats the behavior rules so that
`style.css` also renders saved markup. `src/changes/markerStyles.ts` holds the attribute names and
the palette index; it must not import CSS because Node imports it in tests.

State reaches the stylesheets through attributes: `data-ice-hide-changes`,
`data-ice-show-block-markers` and `data-ice-shared-colors` on the host, `data-ice-change-type` on
every marker and `data-ice-user-style` on each marker with a `data-user-id`. The CSS selects
markers by `data-ice-change-type` so it applies to any configured tag and class.
`getDefaultUserStyleIndex()` maps the user ID to `USER_PALETTE_SIZE` indexes, which must match the
palette rules in the CSS. Shared colors are marked only when `differentialColors` is off, so
`style.css` shows the palette without an editor. The recorder ignores the host attribute changes,
so they are never undo steps.

`applyMarkerStyleAttributes()` sets the marker attributes when markers are created, when existing
markers are described at construction and after `setContentReplaced()`. A mutation observer sets
them on markers the page adds or edits, whether changes are shown or hidden. It only writes
attributes whose value differs, so it doesn't feed back into itself.

Text entries are parsed into sheets of the host's window. Sheet entries are adopted by reference
and may be shared, so `destroy()` removes one adoption of the default sheet and of each of the
instance's sheets, looked up from the instance's own built-in sheet on, rather than every
occurrence.

## Shadow DOM and same-origin iframes

The parent page can pass an editing host from a same-origin iframe to `InlineChangeEditor`.
Use the guards in `src/dom/elements.ts` and `src/dom/events.ts` rather than `instanceof`:
the frame has its own DOM and event constructors. Mutation observation and range helpers
operate within the instance host. Where `Selection.getComposedRanges()` is implemented, selection
helpers can find a composed range in a closed or open shadow root.

Stylesheets are adopted into the host's shadow root, or its document otherwise, so document CSS
does not reach markers in a shadow root. Standalone markup outside an instance should import
`inline-change-editor/style.css`; custom styles and overrides for a shadow root belong inside it
or in its `stylesheets`. A constructed sheet must come from the host's window; the browser rejects
others and construction fails. Chromium and Firefox adopt sheets one at a time, so the previous
list is restored when one is rejected.

## Destroy and reattachment

Destroying an instance:

1. Sets tracking to disabled.
2. Disconnects the mutation observer and clears history.
3. Aborts all lifetime listeners.
4. Restores the original `contenteditable` attribute.
5. Restores original hidden, block-marker and shared-color attributes.
6. Removes the instance's adoptions of the default, built-in and configured stylesheets, keeping
   those made by the page or other instances.

Because markers remain, a new instance can describe and manage them again. A caller that
replaced the whole document first should call `setContentReplaced()` or
`notifyContentReplaced()` on the live instance before editing it.

## Testing

Playwright specs live in `tests/`, organized by feature. Fixtures and reusable helpers live in
`tests/support/`.

Run the suite with:

```bash
nvm use
pnpm test
```

For focused work, use Playwright's file and test filters:

```bash
pnpm test tests/editor/lifecycle.spec.ts
pnpm test tests/history/history.spec.ts
```

Before changes are committed, run:

```bash
pnpm format:check
pnpm lint:check
pnpm typecheck
pnpm test
```
