#!/usr/bin/env bash
# Fails if a commit since the base changes or deletes existing lines in a
# test, a check or a behaviour list, unless the commit carries a
# "Test-change:" trailer saying why. A behaviour line may move unchanged,
# such as out of "Not built yet" once its test passes. A merge commit is
# checked for changes of its own, beyond what its parents bring.
# Usage: check-test-guard.sh [base]. The base defaults to origin/main.
set -euo pipefail

base="${1:-origin/main}"
if ! git rev-parse --verify --quiet "${base}^{commit}" >/dev/null; then
  echo "Base ${base} is not a known commit, so the guard can't tell what to check."
  exit 1
fi

guarded=(
  ':(glob)**/*_test.go'
  ':(glob)**/testdata/**'
  'e2e'
  'internal/termtest'
  'scripts'
  'Makefile'
  '.github/workflows'
)

failed=0
while IFS= read -r commit; do
  [[ -z "$commit" ]] && continue
  if [[ "$(git rev-list --parents -n 1 "$commit" | wc -w)" -gt 2 ]]; then
    touched="$(git diff-tree --cc --name-only --no-commit-id "$commit" -- "${guarded[@]}" docs/behaviour |
      sed 's/^/  /')"
  else
    touched="$(git show --format= --numstat "$commit" -- "${guarded[@]}" |
      awk '$2 != "0" { print "  " $3 }')"
    if ! git show --format= -U0 "$commit" -- docs/behaviour | awk '
        /^(---|\+\+\+) / { next }
        /^-./ { gone[substr($0, 2)]++ }
        /^\+./ { came[substr($0, 2)]++ }
        END { for (l in gone) if (gone[l] > came[l]) exit 1 }'; then
      touched="${touched:+$touched$'\n'}  docs/behaviour"
    fi
  fi
  [[ -z "$touched" ]] && continue

  reason="$(git log -1 --format=%B "$commit" |
    git interpret-trailers --parse | sed -n 's/^Test-change: //p')"
  subject="$(git log -1 --format=%s "$commit")"
  if [[ -n "$reason" ]]; then
    echo "Allowed, by its Test-change trailer: ${commit:0:7} ${subject}"
    echo "  Reason: ${reason}"
    continue
  fi

  echo "Commit ${commit:0:7} \"${subject}\" changes or deletes existing lines in tests, checks or behaviour lists:"
  echo "$touched"
  failed=1
done < <(git rev-list "${base}..HEAD")

if [[ "$failed" -ne 0 ]]; then
  echo
  echo "Adding tests is always fine. Changing or removing one needs a"
  echo "\"Test-change: <why>\" trailer in the commit, and the audit reads every one."
  exit 1
fi
