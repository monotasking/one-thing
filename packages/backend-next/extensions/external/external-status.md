# intro

`extension` manages the extensions in `{{dir}}`.

Usage:
  extension list             what is there and whether it is running
  extension enable <id>      ask the user to let it run
  extension reload [id]      start it again from its files, or all that are enabled; no asking
  extension disable <id>     stop it
  extension log <id>         what it printed, and its errors
  extension api [name]       how to write one: the list of pages, or one page in full

# not-enabled

Extension {{id}} is not enabled, so none of it has run. `extension enable {{id}}` asks the user to allow it.

# running

Extension {{id}} is running the files as they are now.

# resting

Extension {{id}} is enabled and loads without errors. It starts when a conversation picks its model, and stops after 10 minutes without use.

# kept-old

Extension {{id}} is still running the previous version, because the new one failed:
{{problem}}

# stopped

Extension {{id}} is not running:
{{problem}}

# not-replaced

It wants to replace the built-in {{targets}}, so these files do not run until the user allows it. `extension enable {{id}}` asks the user.

# not-taken-over-compact

Its `answer('compact')` for every conversation is not in effect: the user has not allowed it. `extension enable {{id}}` asks the user. With `when: { provider }` it needs no permission.

# loading

An extension is still loading. `extension list` shows how it went.

# off

Extensions are switched off on this machine ({{env}}=1). Nothing in `{{dir}}` runs.

# no-tools

The tools of a conversation are known while the model is answering. Run this again, not in the background.

# denied

The user did not allow {{id}} to run. It stays off.

# disabled

Extension {{id}} is stopped and will not start again until it is enabled.
