# intro

`extension` manages the extensions in `{{dir}}`.

Usage:
  extension list             what is there and whether it is running
  extension enable <id>      ask the user to let it run
  extension reload [id]      start it again from its files, or all that are enabled; no asking
  extension disable <id>     stop it
  extension log <id>         what it printed, and its errors

# not-enabled

Extension {{id}} is not enabled, so none of it has run. `extension enable {{id}}` asks the user to allow it.

# running

Extension {{id}} is running the files as they are now.

# kept-old

Extension {{id}} is still running the previous version, because the new one failed:
{{problem}}

# stopped

Extension {{id}} is not running:
{{problem}}

# loading

An extension is still loading. `extension list` shows how it went.

# off

Extensions are switched off on this machine ({{env}}=1). Nothing in `{{dir}}` runs.

# denied

The user did not allow {{id}} to run. It stays off.

# disabled

Extension {{id}} is stopped and will not start again until it is enabled.
