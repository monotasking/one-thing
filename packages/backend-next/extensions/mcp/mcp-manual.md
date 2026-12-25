# file

---
name: {{server}}
description: {{description}}
---
{{body}}

# body

Run these with the bash tool. `mcp-call` is already on PATH.

{{examples}}

Steps that do not need each other's output go in one command:

    {{together}}

For long text, quotes, backticks or nested values, pass all parameters as one JSON object on stdin. Keep the quotes around 'EOF' so the shell changes nothing:

    mcp-call {{server}} <action> --json - <<'EOF'
    {"param": "line one\nline two with `code`"}
    EOF

On a mistake the command exits with 1 and prints the correct usage.

## Actions

{{actions}}

# body-long

Run these with the bash tool. `mcp-call` is already on PATH. This server has many actions, so only their names are listed here. Parameters of one action: `mcp-call {{server}} <action> --help`.

{{examples}}

Steps that do not need each other's output go in one command:

    {{together}}

For long text, quotes, backticks or nested values, pass all parameters as one JSON object on stdin. Keep the quotes around 'EOF' so the shell changes nothing:

    mcp-call {{server}} <action> --json - <<'EOF'
    {"param": "line one\nline two with `code`"}
    EOF

On a mistake the command exits with 1 and prints the correct usage.

## Actions

{{actions}}
