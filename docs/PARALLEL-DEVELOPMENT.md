# Parallel Feature Development with Git Worktrees

Reusable procedure for executing roadmap phases with isolated parallel tasks.
Derived from the Phase 2.6 (Request Timeout) run; use it for future phases.

Tooling: `scripts/parallel-feature-worktrees.sh` (never destructive).

---

## 1. Phase planning procedure

1. **Identify submodules** — `cat .gitmodules`. None here; if present, they are
   part of the project and must be analysed too.
2. **Read `docs/ROADMAP.md` completely**, then the section for the target part.
3. **Read the docs the part references** (`ARCHITECTURE.md`, `SPECIFICATION.md`,
   `SCHEMA.md`, `TESTING.md`, `AGENTS.md`).
4. **Verify every claim against source.** The roadmap's "verified current
   behavior" table cites file:line — re-check each one. Documentation drifts.
5. **Write the plan** with: objective, current-state analysis, workstreams,
   tasks, dependencies, affected files, UI/backend/DB work, testing, risks,
   documentation, implementation order, acceptance criteria.
6. **Resolve open questions before coding.** Record each decision with its
   rationale in the roadmap so parallel agents cannot diverge.
7. **Present the plan and wait for explicit approval.** No code before approval.

## 2. Parallel task selection rules

A task may be parallelized only when **all** hold:

- Its file set is **disjoint** from every other parallel task.
- Every shared primitive it needs (helper, settings key, API contract) already
  exists on the base commit — land those in a sequential **Wave 0** first.
- It can be tested, reviewed, and merged independently.
- It does not change another task's public contract.

Never parallelize: prerequisite/foundation work, integration tests, or doc sync
that depends on merged code. **Cap: 10 tasks**; use fewer when independence is
not real (Phase 2.6 used 6).

## 3. Worktree creation

```bash
# Wave 0 lands first on its own branch, then:
scripts/parallel-feature-worktrees.sh create <wave0-commit> \
  003:override-api 004:dispatch-executors 005:probe-budget
```

All branches **must** originate from the same commit. The script refuses a dirty
tree and never resets an existing branch or worktree.

## 4. Directory structure

```
<repo>/
├── .claude/worktrees/          # gitignored; excluded from vitest collection
│   ├── feat-2.6-003-override-api/
│   └── feat-2.6-004-dispatch-executors/
├── docs/MERGE-PRESERVATION.md
└── scripts/parallel-feature-worktrees.sh
```

Worktrees live under `.claude/` because `tests/vitest.config.js` already excludes
`**/.claude/**` — otherwise the nested copies break test collection.

## 5. Branch naming convention

```
feat/<phase>-<taskid>-<slug>        # feat/2.6-004-dispatch-executors
feat/<phase>-w0-<slug>              # sequential foundation
```

## 6. Agent assignment

One agent per worktree, one task per agent. The assignment message must state:
the worktree path, the branch, the exact files it may touch, the task's
acceptance criteria, and the tests to run. An agent must never modify another
worktree.

## 7. Worktree isolation

- `node_modules` may be symlinked from the main checkout **only** when the task
  changes no dependencies.
- Ignore the symlink locally via `.git/info/exclude` (`tests/node_modules` is a
  symlink, so the `node_modules/` rule with a trailing slash does not match it).
- Never `git add -A` blindly in a worktree — check `git status` first.

## 8. Shared-resource handling

| Resource | Rule |
|---|---|
| Settings JSON row | Add keys to `DEFAULT_SETTINGS`; never a migration |
| Shared helper | Lives in `open-sse/config/` so both `src/` and `open-sse/` import one copy |
| API contract | Fixed in Wave 0 (request/response shape) |
| Tests directory | Each task adds its own `tests/unit/<feature>-*.test.js` |
| `package-lock.json` | Never regenerate with npm 11 (`AGENTS.md` §1) |

## 9. Testing

Per task, in its own worktree:

```bash
cd tests && npx vitest run unit/<task>.test.js
node scripts/verify-no-undef.mjs
```

Integration gate after merge:

```bash
cd tests && npx vitest run
node tests/__baseline__/verify-no-regression.mjs
node scripts/verify-no-undef.mjs
npm run build
```

The suite is **not** all-green by design (`docs/TESTING.md` §2) — judge only
**new** failures against `known-fails.txt`.

## 10. Review

Review each branch in isolation (`git diff <wave0>..<branch>`). Check: scope
adherence, no unrelated refactors, tests present, guarding tests actually fail
when the feature is reverted.

## 11. Integration

Merge in dependency order into the integration branch. After each merge, re-run
that branch's tests plus the shared gate. Stop and report on any new failure.

## 12. Merge

Only after **explicit merge approval**. Never force-push, never rewrite history,
never merge automatically.

## 13. Cleanup

```bash
scripts/parallel-feature-worktrees.sh cleanup 003:override-api 004:dispatch-executors
git branch -d feat/2.6-003-override-api
```

The script refuses to remove a worktree with uncommitted changes and always
preserves branches for human review.

## 14. Common failure scenarios

| Symptom | Cause | Fix |
|---|---|---|
| `Cannot find package 'vitest'` | `tests/node_modules` symlink missing or tracked-then-removed | Re-create the symlink; ignore it via `.git/info/exclude` |
| Tests collect files from worktrees | Worktrees outside `.claude/` | Move them under `.claude/worktrees/` |
| Two branches conflict in one file | Shared primitive not landed in Wave 0 | Move it to Wave 0 and re-cut branches |
| Feature silently reverted by a merge | No guarding test / not in `MERGE-PRESERVATION.md` | Add the test and the index entry |
| Fake timers don't fire an abort | `AbortSignal.timeout()` uses an internal timer | Spy on `AbortSignal.timeout` and assert the budget value |
| `verify-no-undef` fails | Undeclared identifier (webpack won't catch it) | Fix before committing; never remove the check |
