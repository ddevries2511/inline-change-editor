# AGENTS.md

Practical guidance for coding agents working in `inline-change-editor`.

## Runtime and package manager

- Run from repository root.
- Always activate the project Node version from `.nvmrc` before running Node-based tooling.
  - `nvm` users: `nvm use`
  - `fnm` users: `fnm use`
- Use `pnpm` for dependency and script commands. Its version is pinned by `packageManager` in `package.json`.

```bash
# Use one:
nvm use
# or
fnm use
pnpm -v
```

## Environment and install

- Copy env file when needed: `cp .env.example .env`.
- Preferred installation command:

```bash
pnpm i
```

## Common workflows

- Start dev server: `pnpm dev`
- Run Playwright tests: `pnpm test`
- Type-check `src/`, `demo/`, `tests/` and the Vite and Playwright configs: `pnpm typecheck`
- Run lint + typecheck + format check: `pnpm pre-commit` (also run by the Git pre-commit hook when JS/TS files are staged)
- Build the library (ESM and bundled `.d.ts` in `dist/`): `pnpm build`
- Build the demo page (into `dist-demo/`, served by `pnpm preview`): `pnpm build:demo`

Use targeted scripts (`pnpm lint`, `pnpm typecheck`, `pnpm format`, `pnpm test`, `pnpm build`) when a narrower check is sufficient. CI runs the format, lint and type checks, both builds and the Playwright tests.

## Editing expectations

- Keep changes scoped to the requested task; avoid unrelated refactors.
- Follow existing TypeScript patterns and the file organization described under "Project layout" in the README: library code by domain in `src/`, the demo in `demo/`, test support in `tests/support/`. Keep imports in `src/` pointing down that layout.
- Follow common best practices and patterns.
- Do not commit secrets (especially `.env` contents, registry tokens, or API keys).
- Only create git commits when the user has explicitly asked for or approved committing.
- Ensure code style conforms to Oxfmt as defined by this repository (`pnpm format:fix`).
- Prefer importing TypeScript functions and types via `compilerOptions.paths` aliases rather than relative paths.
- Do not go beyond this repository's scope; do not make changes to other repositories or external systems unless explicitly asked.
- Make use of the available import aliases whenever possible.
- The usage of the project's custom utility functions is prefered.
- The usage of `satisfies` is prefered over `as`.
- The usage of `const` is prefered over `let` and `var`.
- Prefer explicit exports outside barrel files.
- Use ES6+ syntax.
- Prefer the usage of browser native APIs and web standards.
- Whatever functionalities can be handled by the browser should be done by the browser.
- Organize custom types in the `src/types` directory.
- Functions should comply with the 'single responsibility' principle.
- Functions and types should be documented using JsDoc/DocBlock.
- Suggest potential tools/libraries/packages/etc. that could simplify the code.
- Prefer better performing functions over loops.
- Prevent code duplication and apply the DRY principle.
- Prefer the usage of template literals for string concatenation.
- Keep the documentation synchronized with any changes.
- Prefer to read from the resolved instance config instead of passing paramaters.
- Use the guards in `src/dom/elements.ts` and `src/dom/events.ts` rather than `instanceof`

## Validation policy for agents

- For code changes, run the smallest relevant checks first, then broader checks when needed.
- Minimum default after non-trivial code edits: `pnpm format:check`, `pnpm lint:check`, `pnpm typecheck`, and relevant tests.
- For docs-only changes, no build/test run is required unless behavior is affected.

## Rules when using git and GitHub

- A git commit message should be short and should fit in a single line.
- A commit message should follow the Conventional Commit convention.
- Always add a `Co-authored-by` trailer to any git commit message (separated by a blank line), using the active agent identity.
- Keep the trailer identity consistent within a commit. Examples:
  - `Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>`
  - `Co-authored-by: opencode-agent[bot] <219766164+opencode-agent[bot]@users.noreply.github.com>`
- Be extremely short and to the point in the description (--body) when creating PRs using `gh`
- DO NOT commit and push on the main branch unless explicitly asked.
- DO NOT amend commits or force push unless explicitly asked.
- Prefer `git merge` over `git rebase` for local branch history cleanup, unless explicitly asked to rebase.
