#!/usr/bin/env bash
# parallel-feature-worktrees.sh — safe helper for roadmap parallel development.
#
# See docs/PARALLEL-DEVELOPMENT.md for the full procedure.
#
# DESIGN RULES (do not relax):
#   * Never deletes or overwrites an existing worktree, branch, or working tree.
#   * Never touches application code.
#   * Refuses to run on a dirty tree.
#   * Every command is idempotent: re-running is a no-op, not a destructive reset.
#
# Usage:
#   scripts/parallel-feature-worktrees.sh create  <base-ref> <spec>...
#   scripts/parallel-feature-worktrees.sh list
#   scripts/parallel-feature-worktrees.sh status
#   scripts/parallel-feature-worktrees.sh cleanup <spec>...
#
# <spec> is "<number>:<slug>" e.g. "003:override-api".
# Creates branch feat/<phase>-<number>-<slug> at <base-ref> in
# .claude/worktrees/feat-<phase>-<number>-<slug>.
#
# Env:
#   PHASE   phase label used in branch/worktree names (default: 2.6)
#   WT_ROOT worktree root directory (default: .claude/worktrees)

set -euo pipefail

PHASE="${PHASE:-2.6}"
WT_ROOT="${WT_ROOT:-.claude/worktrees}"
REPO_ROOT="$(git rev-parse --show-toplevel)"

cd "$REPO_ROOT"

die() { printf 'error: %s\n' "$*" >&2; exit 1; }
info() { printf '  %s\n' "$*"; }

require_clean_tree() {
  if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
    die "working tree has uncommitted changes — commit or stash first (refusing to branch from a dirty tree)"
  fi
}

branch_for() { printf 'feat/%s-%s-%s' "$PHASE" "${1%%:*}" "${1##*:}"; }
wt_for() { printf '%s/feat-%s-%s-%s' "$WT_ROOT" "$PHASE" "${1%%:*}" "${1##*:}"; }

cmd_create() {
  [ "$#" -ge 2 ] || die "usage: create <base-ref> <spec>..."
  local base="$1"; shift
  require_clean_tree
  git rev-parse --verify --quiet "$base^{commit}" >/dev/null || die "base ref not found: $base"

  mkdir -p "$WT_ROOT"
  local created=0 skipped=0
  for spec in "$@"; do
    [[ "$spec" == *:* ]] || die "bad spec (want <number>:<slug>): $spec"
    local br wt
    br="$(branch_for "$spec")"
    wt="$(wt_for "$spec")"

    if [ -e "$wt" ]; then
      info "SKIP  $wt (already exists — not touching it)"
      skipped=$((skipped + 1)); continue
    fi
    if git show-ref --verify --quiet "refs/heads/$br"; then
      info "SKIP  branch $br (already exists — not resetting it)"
      skipped=$((skipped + 1)); continue
    fi

    git worktree add -b "$br" "$wt" "$base" >/dev/null
    info "OK    $br -> $wt"
    created=$((created + 1))
  done
  printf '\n%d created, %d skipped. All branches cut from %s.\n' "$created" "$skipped" "$base"
}

cmd_list() {
  git worktree list
}

cmd_status() {
  git worktree list --porcelain | awk '
    /^worktree / { wt=$2 }
    /^branch /   { br=$2; printf "%-55s %s\n", wt, br }
  '
  printf '\n'
  for d in "$WT_ROOT"/*/; do
    [ -d "$d" ] || continue
    local dirty
    dirty="$(git -C "$d" status --porcelain --untracked-files=no | wc -l | tr -d ' ')"
    printf '%-55s %s uncommitted\n' "$(basename "$d")" "$dirty"
  done
}

cmd_cleanup() {
  [ "$#" -ge 1 ] || die "usage: cleanup <spec>..."
  for spec in "$@"; do
    local br wt
    br="$(branch_for "$spec")"
    wt="$(wt_for "$spec")"
    if [ ! -d "$wt" ]; then
      info "SKIP  $wt (does not exist)"
      continue
    fi
    if [ -n "$(git -C "$wt" status --porcelain)" ]; then
      die "refusing to remove $wt — it has uncommitted changes. Commit, or delete it yourself after review."
    fi
    # Branch is intentionally NOT deleted: branches are only removed by a human
    # after the merge is reviewed and approved.
    git worktree remove "$wt"
    info "OK    removed worktree $wt (branch $br kept)"
  done
  printf '\nBranches were preserved. Delete them manually once merged:\n'
  printf '  git branch -d <branch>\n'
}

case "${1:-}" in
  create)  shift; cmd_create "$@" ;;
  list)    cmd_list ;;
  status)  cmd_status ;;
  cleanup) shift; cmd_cleanup "$@" ;;
  *)
    sed -n '2,26p' "$0" | sed 's/^# \{0,1\}//'
    exit 1
    ;;
esac
