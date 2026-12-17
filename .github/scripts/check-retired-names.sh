#!/bin/sh
# Fail if the retired model prefix or the old two-word model name comes back
# into the tracked text tree.
# Usage: sh .github/scripts/check-retired-names.sh [<revision>]
# With no revision it checks the working tree, as CI does after checkout.

set -u

root=$(git rev-parse --show-toplevel) || exit 2
cd "$root" || exit 2

revision=${1:-}
if [ -n "$revision" ]; then
  set -- "$revision"
else
  set --
fi

# Built from pieces so this file does not match its own check.
prefix='STR''ATA'
prefix="${prefix}_"
old_name='Str''ata'
old_name="$old_name Models"

status=0
hits=$(git grep -n -I -i -F -e "$prefix" -e "$old_name" "$@" --) || status=$?

if [ "$status" -eq 1 ]; then
  echo "No retired model names in tracked text files${revision:+ ($revision)}."
  exit 0
fi

if [ "$status" -ne 0 ]; then
  echo "git grep failed with status $status" >&2
  exit "$status"
fi

printf '%s\n' "$hits"
echo "::error::Found a retired model name. Use the current Nostroma name instead."
exit 1
