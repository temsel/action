#!/bin/sh
# Makes a release of the action from the commit that is checked out.
#
#   tools/release.sh [VERSION]
#
# VERSION is as 1.0.0; without it, the version in package.json. Two tags are
# pushed to origin: v1.0.0, which never moves again, and v1, which is moved to
# it, so that `uses: temsel/action@v1` gets every release of the first version.
set -eu

version=${1:-}
version=${version#v}
if [ -z "$version" ]; then
    version=$(sed -n 's/^ *"version": *"\(.*\)",*$/\1/p' package.json | head -n 1)
fi
if ! printf '%s\n' "$version" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$'; then
    echo "release: \`$version\` is not a version as 1.0.0" >&2
    exit 1
fi
major=${version%%.*}

if [ -n "$(git ls-remote --tags origin "refs/tags/v$version")" ]; then
    echo "release: v$version is there already. Give the next version, or change it in package.json." >&2
    exit 1
fi

git tag "v$version"
git tag -f "v$major" "v$version" >/dev/null
git push origin "refs/tags/v$version"
git push -f origin "refs/tags/v$major"
echo "released v$version; v$major is now $(git rev-parse --short "v$major")"
if [ -n "${GITHUB_OUTPUT:-}" ]; then
    echo "tag=v$version" >>"$GITHUB_OUTPUT"
    echo "major=v$major" >>"$GITHUB_OUTPUT"
fi
