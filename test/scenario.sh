#!/bin/sh
# Makes a small repository with one change in it, to try the action on.
#
#   test/scenario.sh NAME DIR
#
# DIR becomes a git repository: the fixture is its main branch, and the working
# tree is on a branch `change` with the change NAME committed.
set -eu
name=$1
dir=$2
here=$(cd "$(dirname "$0")" && pwd)

rm -rf "$dir"
mkdir -p "$dir"
cp -R "$here/fixture/." "$dir/"
cd "$dir"
printf '__pycache__/\n.pytest_cache/\n' >.gitignore
git init -q -b main
git config user.name fixture
git config user.email fixture@example.invalid
git add -A
git commit -q -m "The shop"
git checkout -q -b change

case "$name" in
    allow)
        # The same sum, written another way.
        cat >shop/cart.py <<'PY'
def total(items):
    """Sum of price times quantity, in cents."""
    cents = 0
    for item in items:
        cents += item["price"] * item["quantity"]
    return cents


def count(items):
    return sum(item["quantity"] for item in items)
PY
        ;;
    block)
        # Forgets the quantity.
        sed -i.bak 's/item\["price"\] \* item\["quantity"\]/item["price"]/' shop/cart.py
        rm shop/cart.py.bak
        ;;
    weakened)
        # Changes what is shown, and the tests to agree with it.
        sed -i.bak 's/ EUR"/ €"/' shop/money.py
        sed -i.bak 's/ EUR"/ €"/' tests/test_money.py
        rm shop/money.py.bak tests/test_money.py.bak
        ;;
    unread)
        # A file no test opens.
        sed -i.bak 's/{name}: {cents}/{name} = {cents}/' shop/report.py
        rm shop/report.py.bak
        ;;
    docs)
        printf '# The shop\n' >README.md
        ;;
    changelog)
        # A file that no test reads, and that is no code.
        printf -- '- Prices are in cents.\n' >>CHANGELOG.md
        ;;
    *)
        echo "no such scenario: $name" >&2
        exit 2
        ;;
esac
git add -A
git commit -q -m "$name"
