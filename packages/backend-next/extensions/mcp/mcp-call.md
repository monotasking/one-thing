# environment

Connected services. Each works like a skill: before using one for the first time, read its SKILL.md with the read tool, then run its command with the bash tool.

# action

mcp-call {{server}} {{action}}
{{description}}
{{params}}

All parameters as one JSON object on stdin: mcp-call {{server}} {{action}} --json - <<'EOF' ... EOF

# servers

Usage: mcp-call <server> <action> --param value
Before using a server for the first time, read its SKILL.md.

Servers:

{{servers}}

# no-server

error: no server named {{server}}

# not-connected

error: server {{server}} is {{status}}{{reason}}

# no-action

error: {{server}} has no action named {{action}}

# bad-params

error: {{problem}}

# denied

用户没有放行({{by}})

# denied-unasked

现在问不到用户,这一次没有执行。命令转到后台之后就不能再问,要用户同意的调用放在前台跑

# failed

error: {{problem}}
