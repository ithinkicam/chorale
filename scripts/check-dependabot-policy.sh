#!/usr/bin/env bash
# Runs the auto-merge policy from a dependabot-auto-merge workflow file
# against updates that must merge and updates that must wait, and checks
# the step's inputs and the merge job's order. It also runs the files step
# before the policy, against a stand-in gh, and checks the decide job's
# permissions. Usage:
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

# words prints the words of a folded list on one line, separated by spaces.
words() {
  awk '{ $1 = $1; if (NF) print }' | tr '\n' ' '
}

# maps reports whether an env block holds exactly the line "var: value".
maps() {
  printf '%s\n' "$1" | awk -v want="$2: $3" '{ sub(/^ +/, "") } $0 == want { found = 1 } END { exit !found }'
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

held_back=$(printf '%s\n' "$env_block" | block '^ *HELD_BACK: >-$' | words)
for name in github.com/charmbracelet/x/exp/teatest/v2 github.com/charmbracelet/x/exp/golden dependabot/fetch-metadata @agentclientprotocol/claude-agent-acp github.com/coder/acp-go-sdk; do
  case " $held_back " in
    *" $name "*) ;;
    *) fail "HELD_BACK doesn't name $name" ;;
  esac
done

held_back_folders=$(printf '%s\n' "$env_block" | block '^ *HELD_BACK_FOLDERS: >-$' | words)
for folder in adapters/claude-agent-acp; do
  case " $held_back_folders " in
    *" $folder "*) ;;
    *) fail "HELD_BACK_FOLDERS doesn't name $folder" ;;
  esac
done

for mapping in ECOSYSTEM=package-ecosystem UPDATE_TYPE=update-type DEPENDENCIES=dependency-names; do
  var=${mapping%%=*}
  output=${mapping#*=}
  if ! maps "$env_block" "$var" "\${{ steps.metadata.outputs.$output }}"; then
    fail "$var isn't mapped to steps.metadata.outputs.$output"
  fi
done

files_step=$(block '^ *- id: files$' < "$workflow")
files_run=""
if [[ -z "$files_step" ]]; then
  fail "$workflow has no step with id files"
else
  files_env=$(printf '%s\n' "$files_step" | block '^ *env:$')
  files_run=$(printf '%s\n' "$files_step" | block '^ *run: [|]$' | dedent)
  for mapping in GH_TOKEN=github.token REPOSITORY=github.repository PR_NUMBER=github.event.pull_request.number CHANGED_COUNT=github.event.pull_request.changed_files; do
    var=${mapping%%=*}
    value=${mapping#*=}
    if ! maps "$files_env" "$var" "\${{ $value }}"; then
      fail "the files step doesn't map $var to $value"
    fi
  done
fi

scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
printf '%s\n' "$run_block" > "$scratch/policy.sh"
printf '%s\n' "$files_run" > "$scratch/files.sh"

mkdir "$scratch/bin"
cat > "$scratch/bin/gh" <<'EOF'
#!/usr/bin/env bash
want=(api --paginate repos/example/chorale/pulls/7/files --jq '.[].filename')
if [[ $# -ne ${#want[@]} ]]; then exit 1; fi
i=0
for arg in "$@"; do
  if [[ "$arg" != "${want[$i]}" ]]; then exit 1; fi
  i=$((i + 1))
done
if [[ "$STAND_IN_GH_FAILS" == 1 ]]; then exit 1; fi
for path in $STAND_IN_GH_FILES; do
  printf '%s\n' "$path"
done
EOF
chmod +x "$scratch/bin/gh"

# decide runs the files step, when there is one, and then the policy for one
# update, and prints the merge value the policy sets. Its arguments are the
# ecosystem, the update type, the dependency names, the changed files, the
# changed-file count, and 1 when gh must fail.
decide() {
  local temp out
  temp=$(mktemp -d "$scratch/runner.XXXXXX")
  out="$temp/output"
  : > "$out"
  if [[ -n "$files_run" ]]; then
    if ! PATH="$scratch/bin:$PATH" STAND_IN_GH_FILES="$4" STAND_IN_GH_FAILS="$6" \
      GH_TOKEN=stand-in REPOSITORY=example/chorale PR_NUMBER=7 CHANGED_COUNT="$5" RUNNER_TEMP="$temp" \
      bash -e -o pipefail "$scratch/files.sh" > /dev/null 2>&1; then
      return
    fi
  fi
  ECOSYSTEM="$1" UPDATE_TYPE="$2" DEPENDENCIES="$3" HELD_BACK="$held_back" HELD_BACK_FOLDERS="$held_back_folders" \
    RUNNER_TEMP="$temp" GITHUB_OUTPUT="$out" \
    bash -e -o pipefail "$scratch/policy.sh" > /dev/null 2>&1
  sed -n 's/^merge=//p' "$out" | tail -n 1
}

# expect checks the merge value for one update. Its arguments are the wanted
# value, a label, the ecosystem, the update type, the dependency names and the
# changed files, then optionally the changed-file count, which defaults to the
# number of files, and 1 when gh must fail.
expect() {
  local want=$1 label=$2 count got
  count=${7:-$(printf '%s\n' $6 | grep -c .)}
  got=$(decide "$3" "$4" "$5" "$6" "$count" "${8:-0}")
  if [[ "$got" != "$want" ]]; then
    fail "$label: merge=${got:-<unset>}, want merge=$want"
  fi
}

patch=version-update:semver-patch
minor=version-update:semver-minor
major=version-update:semver-major
go_files="go.mod go.sum"
npm_files="package.json package-lock.json"
adapter=@agentclientprotocol/claude-agent-acp
library=github.com/coder/acp-go-sdk

expect true "a Go patch update" go_modules "$patch" golang.org/x/text "$go_files"
expect true "an npm minor update, spelt npm_and_yarn" npm_and_yarn "$minor" @fission-ai/openspec "$npm_files"
expect true "an npm minor update, spelt npm" npm "$minor" @fission-ai/openspec "$npm_files"
expect true "a grouped Go update of two dependencies" go_modules "$patch" "golang.org/x/text, golang.org/x/sys" "$go_files"
expect true "a root-only npm update of zod" npm_and_yarn "$patch" zod "$npm_files"
expect true "an npm update of zod in a folder that only starts like the adapter's" npm_and_yarn "$patch" zod "adapters/claude-agent-acp-old/package.json"

expect false "a GitHub Actions patch update" github_actions "$patch" actions/checkout ".github/workflows/ci.yml"
expect false "an unknown ecosystem" docker "$patch" golang.org/x/text "Dockerfile"
expect false "a Go major update" go_modules "$major" golang.org/x/text "$go_files"
expect false "a Go update with no update type" go_modules "" golang.org/x/text "$go_files"
expect false "teatest, held back" go_modules "$patch" github.com/charmbracelet/x/exp/teatest/v2 "$go_files"
expect false "golden, held back" go_modules "$patch" github.com/charmbracelet/x/exp/golden "$go_files"
expect false "fetch-metadata, held back" go_modules "$patch" dependabot/fetch-metadata "$go_files"
expect false "a grouped Go update with one held-back dependency" go_modules "$patch" "golang.org/x/text, github.com/charmbracelet/x/exp/golden" "$go_files"
expect false "an update with no dependencies" go_modules "$patch" "" "$go_files"
expect false "the ACP adapter, held back" npm_and_yarn "$patch" "$adapter" "$npm_files"
expect false "a grouped npm update with the ACP adapter" npm_and_yarn "$patch" "@fission-ai/openspec, $adapter" "$npm_files"
expect false "the ACP library, held back" go_modules "$patch" "$library" "$go_files"
expect false "a grouped Go update with the ACP library" go_modules "$patch" "golang.org/x/text, $library" "$go_files"
expect false "an update changing only the adapter's folder" npm_and_yarn "$patch" @anthropic-ai/claude-agent-sdk "adapters/claude-agent-acp/package.json adapters/claude-agent-acp/package-lock.json"
expect false "an update changing the root lockfile and the adapter's lockfile" npm_and_yarn "$patch" zod "package-lock.json adapters/claude-agent-acp/package-lock.json"
expect false "a root-only update whose files can't be listed" npm_and_yarn "$patch" zod "$npm_files" "" 1
expect false "a root-only update whose file list comes back short" npm_and_yarn "$patch" zod "package-lock.json" 2
expect false "a root-only update whose file list comes back empty" npm_and_yarn "$patch" zod "" 0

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
permissions=$(printf '%s\n' "$decide_job" | block '^    permissions:$' | awk '{ $1 = $1; if (NF) print }' | sort)
if [[ "$permissions" != $'contents: read\npull-requests: read' ]]; then
  fail "the decide job's permissions aren't exactly contents: read and pull-requests: read"
fi
if [[ -n "$files_step" ]]; then
  files_line=$(printf '%s\n' "$decide_job" | grep -nE '^ *- id: files$' | head -n 1 | cut -d: -f1)
  policy_line=$(printf '%s\n' "$decide_job" | grep -nE '^ *- id: policy$' | head -n 1 | cut -d: -f1)
  if [[ -z "$files_line" || -z "$policy_line" ]] || (( files_line > policy_line )); then
    fail "the decide job's files step doesn't come before its policy step"
  fi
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
