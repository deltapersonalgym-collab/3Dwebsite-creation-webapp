#!/usr/bin/env bash
# release-check.sh <commit>: only a commit of main that passed CI goes to production.
#
# It has passed when a push has started a run of ci.yml for exactly this commit, and that run is green:
#   - A run is green only when all of its jobs are. A list of jobs here would miss the ones that are added later.
#   - Starting the failed jobs again turns the same run green, so an attempt that failed does not block a commit.
#   - The run of a pull request does not count. It tests a merge with main, which is another commit.
set -euo pipefail

sha=${1:-}
stop() {
  echo "::error::$*"
  exit 1
}

[[ $sha =~ ^[0-9a-f]{40}$ ]] || stop "Give all 40 characters of the commit"
git merge-base --is-ancestor "$sha" origin/main || stop "$sha is not on main"

runs="repos/$GITHUB_REPOSITORY/actions/workflows/ci.yml/runs?head_sha=$sha&event=push&per_page=1"
passed=$(gh api "$runs&status=success" --jq '.total_count')
if [[ $passed =~ ^[1-9][0-9]*$ ]]; then
  echo "CI passed for $sha"
  exit 0
fi

# Tell what to do next. The newest run comes first
newest=$(gh api "$runs" --jq '.workflow_runs[] | "\(.conclusion // "unfinished") \(.html_url)"')
read -r result url <<<"$newest"
case $result in
  '') stop "CI has no run for $sha that a push started. Push a branch that ends at this commit, and deploy when the run is green" ;;
  unfinished) stop "CI is still running for $sha. Deploy when the run is green: $url" ;;
  *) stop "CI did not pass for $sha ($result). Start the failed jobs again, and deploy when the run is green: $url" ;;
esac
