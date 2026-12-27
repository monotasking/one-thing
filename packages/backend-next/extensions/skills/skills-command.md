# intro

A skill with a <command> also comes with a program. Run that command with the bash tool, the way its SKILL.md shows.

# not-available

{{name}}: not available in this session

# outside

{{name}}: the program must be inside the skill directory

# denied

用户没有放行({{by}})

# denied-unasked

现在问不到用户,这一次没有执行。命令转到后台之后就不能再问,要用户同意的命令放在前台跑

# secrets-missing

{{name}}: not run, it needs {{keys}} and the user has not filled it in. Ask the user to fill it in under 设置 → 扩展 → Skill → {{name}}. Do not ask for the value in this conversation

# secrets-locked

{{name}}: not run, it needs {{keys}} and the credential store is locked. Tell the user to unlock it in the onething settings

# tool-ready

{{name}} is now a command in bash

# tool-plain

{{name}} was saved as a skill without a command. To make it a tool, add onething-command under metadata

# tool-off

{{name}} is turned off in the onething settings, so it is not a command

# tool-problem

{{file}}: {{problem}}
