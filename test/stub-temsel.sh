#!/bin/sh
# Stands in for temsel where only the action around it is tried:
# notes what it was asked, and answers with the file STUB_JSON names.
case "${1:-}" in
    --version)
        echo "temsel 0.0.0-stub"
        exit 0
        ;;
esac
printf '%s\n' "$*" >>"$STUB_ASKED"
cat "$STUB_JSON"
exit "${STUB_EXIT:-0}"
