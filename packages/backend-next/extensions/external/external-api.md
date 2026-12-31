# Extension API

`extension api <name>` prints one of these in full.

- `manifest`: the manifest, settings the user can change, keys
- `moments`: what each moment gives, what a handler can change, how long it has
- `messages`: what a message, a part of it and a tool result hold
- `sessions`: read, create, message, rename or stop conversations
- `conversation`: what `sessions.get`, `sessions.task` and `messagesOnBranch` give
- `models`: ask a model
- `providers`: add a model provider
- `basics`: bash commands, stored data, running programs, log, other extensions
- `tools`: the tools the model has in this conversation and their arguments

`api.ledger` and `api.sessions.observe` exist but will still change. Do not use them.
