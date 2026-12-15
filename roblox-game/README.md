# roblox-game

A Roblox game project, kept separate from the RO server in the rest of this
repository. Nothing here is used by, or depends on, the RO stack.

## Layout

```
default.project.json   Rojo project: maps src/ into the Roblox DataModel
src/server             -> ServerScriptService.Server
src/client             -> StarterPlayer.StarterPlayerScripts.Client
src/shared             -> ReplicatedStorage.Shared
```

## Use

Needs [Rojo](https://rojo.space) and its Roblox Studio plugin, on the machine
that runs Studio.

```bash
rojo serve
```

Then in Studio: Rojo plugin -> Connect. Edits under `src/` sync live.

Without Rojo, paste each file into a Script / LocalScript / ModuleScript at the
location shown above.
