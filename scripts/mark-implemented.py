"""Marks OpenAPI operations as implemented: python3 scripts/mark-implemented.py getHealth getMe ..."""
import re, sys
path = "docs/api/openapi.yaml"
text = open(path).read()
for op in sys.argv[1:]:
    pattern = re.compile(rf"^(\s*)operationId: {re.escape(op)}\n(?!\1x-implemented)", re.M)
    text, n = pattern.subn(lambda m: f"{m.group(1)}operationId: {op}\n{m.group(1)}x-implemented: true\n", text)
    if n == 0 and f"operationId: {op}\n" not in text:
        sys.exit(f"unknown operationId: {op}")
open(path, "w").write(text)
