#!/usr/bin/env bash
# Runs the auto-merge policy from a dependabot-auto-merge workflow file
# against updates that must merge and updates that must wait, and checks
# the step's inputs and the merge job's order. Usage:
#   scripts/check-dependabot-policy.sh .github/workflows/dependabot-auto-merge.yml
set -uo pipefail

workflow=${1:-}
if [[ -z "$workflow" || ! -f "$workflow" ]]; then
  echo "usage: $0 <workflow file>"
  exit 2
fi

# block prints the lines nested under the first line matching pattern, with
# their indentation, stopping at the next line indented no deeper.
block() {
  awk -v pattern="$1" '
    !on && $0 ~ pattern { indent = match($0, /[^ ]/) - 1; on = 1; next }
    on {
      if ($0 ~ /^[ \t]*$/) { print; next }
      if (match($0, /[^ ]/) - 1 <= indent) exit
      print
    }
  '
}

# dedent removes the indentation of the first non-blank line from every line.
dedent() {
  awk '
    !set && $0 !~ /^[ \t]*$/ { n = match($0, /[^ ]/) - 1; set = 1 }
    { print (set ? substr($0, n + 1) : $0) }
  '
}

failures=0
fail() {
  echo "FAIL: $*"
  failures=$((failures + 1))
}

step=$(block '^ *- id: policy$' < "$workflow")
if [[ -z "$step" ]]; then
  echo "FAIL: $workflow has no step with id policy."
  exit 1
fi
env_block=$(printf '%s\n' "$step" | block '^ *env:$')
run_block=$(printf '%s\n' "$step" | block '^ *run: [|]$' | dedent)
if [[ -z "$run_block" ]]; then
  echo "FAIL: the policy step has no run block."
  exit 1
fi

held_back=$(printf '%s\n' "$env_block" | block '^ *HELD_BACK: >-$' | awk '{ $1 = $1; if (NF) print }' | tr '\n' ' ')
for name in github.com/charmbracelet/x/exp/teatest/v2 github.com/charmbracelet/x/exp/golden dependabot/fetch-metadata; do
  case " $held_back " in
    *" $name "*) ;;
    *) fail "HELD_BACK doesn't name $name" ;;
  esac
done

for mapping in ECOSYSTEM=package-ecosystem UPDATE_TYPE=update-type DEPENDENCIES=dependency-names; do
  var=${mapping%%=*}
  output=${mapping#*=}
  if ! printf '%s\n' "$env_block" | grep -Eq "^ *$var: \\$\\{\\{ steps\\.metadata\\.outputs\\.$output \\}\\}\$"; then
    fail "$var isn't mapped to steps.metadata.outputs.$output"
  fi
done

scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
printf '%s\n' "$run_block" > "$scratch/policy.sh"

# decide runs the policy for one update and prints the merge value it sets.
decide() {
  local out="$scratch/output"
  : > "$out"
  ECOSYSTEM="$1" UPDATE_TYPE="$2" DEPENDENCIES="$3" HELD_BACK="$held_back" GITHUB_OUTPUT="$out" \
    bash -e -o pipefail "$scratch/policy.sh" > /dev/null 2>&1
  sed -n 's/^merge=//p' "$out" | tail -n 1
}

expect() {
  local want=$1 label=$2 got
  got=$(decide "$3" "$4" "$5")
  if [[ "$got" != "$want" ]]; then
    fail "$label: merge=${got:-<unset>}, want merge=$want"
  fi
}

patch=version-update:semver-patch
minor=version-update:semver-minor
major=version-update:semver-major

expect true "a Go patch update" go_modules "$patch" golang.org/x/text
expect true "an npm minor update, spelt npm_and_yarn" npm_and_yarn "$minor" @fission-ai/openspec
expect true "an npm minor update, spelt npm" npm "$minor" @fission-ai/openspec
expect true "a grouped Go update of two dependencies" go_modules "$patch" "golang.org/x/text, golang.org/x/sys"

expect false "a GitHub Actions patch update" github_actions "$patch" actions/checkout
expect false "an unknown ecosystem" docker "$patch" golang.org/x/text
expect false "a Go major update" go_modules "$major" golang.org/x/text
expect false "a Go update with no update type" go_modules "" golang.org/x/text
expect false "teatest, held back" go_modules "$patch" github.com/charmbracelet/x/exp/teatest/v2
expect false "golden, held back" go_modules "$patch" github.com/charmbracelet/x/exp/golden
expect false "fetch-metadata, held back" go_modules "$patch" dependabot/fetch-metadata
expect false "a grouped Go update with one held-back dependency" go_modules "$patch" "golang.org/x/text, github.com/charmbracelet/x/exp/golden"
expect false "an update with no dependencies" go_modules "$patch" ""

# job_line prints the job-level line of a job that starts with key.
job_line() {
  printf '%s\n' "$1" | grep -E "^    $2: " | head -n 1 | sed 's/^ *//'
}

decide_job=$(block '^  decide:$' < "$workflow")
if [[ "$(job_line "$decide_job" if)" != "if: github.event.pull_request.user.login == 'dependabot[bot]' && github.event.pull_request.head.repo.full_name == github.repository" ]]; then
  fail "the decide job doesn't run only for dependabot[bot] pull requests from this repository"
fi
if ! printf '%s\n' "$decide_job" | block '^    outputs:$' | grep -Eq '^ *merge: \$\{\{ steps\.policy\.outputs\.merge \}\}$'; then
  fail "the decide job's merge output isn't steps.policy.outputs.merge"
fi

merge_job=$(block '^  merge:$' < "$workflow")
if [[ "$(job_line "$merge_job" needs)" != "needs: decide" ]]; then
  fail "the merge job doesn't need decide"
fi
if [[ "$(job_line "$merge_job" if)" != "if: needs.decide.outputs.merge == 'true'" ]]; then
  fail "the merge job doesn't run only when decide's merge output is true"
fi
if printf '%s\n' "$merge_job" | grep -Eq '^[ -]*uses:'; then
  fail "the merge job uses an action"
fi
if printf '%s\n' "$merge_job" | grep -qi 'checkout'; then
  fail "the merge job checks out code"
fi

auto_line=$(printf '%s\n' "$merge_job" | grep -n 'gh pr merge --auto' | head -n 1 | cut -d: -f1)
approve_line=$(printf '%s\n' "$merge_job" | grep -n 'gh pr review --approve' | head -n 1 | cut -d: -f1)
if [[ -z "$auto_line" || -z "$approve_line" ]]; then
  fail "the merge job doesn't both turn on auto-merge and approve"
elif (( auto_line > approve_line )); then
  fail "the merge job approves before it turns on auto-merge"
fi

if (( failures > 0 )); then
  echo "Checks failed for the auto-merge policy of $workflow: $failures."
  exit 1
fi
