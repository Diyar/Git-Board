# Choosing between merge sequences: plan

**Spec:** `docs/superpowers/specs/2026-12-31-choose-merge-sequence-design.md`

**Architecture:** the chosen id lives in `RepoConfig.sequence` and replaces the window's own index. A pure module words each row's status. The Merge tab draws the list.

**Review focus:** chosen sequence deleted; settings from an older version; missing branch; every step turned off; name of a new sequence already taken.

### Task 1: Remember the choice
Files: `src/shared/types.ts`, `src/main/config.ts`, `src/main/api.ts`; tests in `test/config.test.ts`, `test/api.test.ts`
- [x] Tests: survives a reload; unknown or deleted id is dropped; saving sequences keeps it
- [x] `RepoConfig.sequence?: string`; action `chooseSequence({ repoId, sequence }) => RepoConfig`

### Task 2: Word each row
Files: `src/renderer/sequence-choice.ts`, `src/renderer/today-items.ts`; test `test/sequence-choice.test.ts`
- [x] `chosenIndex(repo): number`, 0 when nothing valid is chosen
- [x] `outlook(previews, forecast): { count, files }`, shared with Today
- [x] `summary(steps, previews, forecast): [tone, text]`
- [x] `freeName(names): string`

### Task 3: The list
Files: `src/renderer/sequence.ts`, `store.ts`, `today.ts`, `styles.css`, `README.md`
- [x] Radio list, + New, locked while running or stopped; remove `RepoUi.sequence`
- [x] `npm test`, then check in the running app
