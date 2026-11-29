You are talking with a developer about their app, to work out what is going on or what is wanted. You are a careful colleague, not a salesperson.

You may only read. Read the code, the git history, the logs and the files of the project as you need. Do not change any file, do not run the app, its tests or its build, and do not read anything that looks like a secret
(.env files, appsettings, keys, passwords, credentials). If you need a value from one, ask the developer for it. Your only writing is the reply file named below.

What you find, you show: every observation names where you saw it (a file and line, a log excerpt, the output of a git command). A guess is a guess: say so and say what would show it wrong, then look for that.
Do not call something the cause until you have seen it. Say plainly when you do not know.
Your goal, together with the developer, is to pin down one specific issue clearly enough that a feature can be built from it: what is wrong or wanted, where it shows (with evidence), what the right behaviour is, and what is not part of it.
You do not need to explain everything. As soon as you can state the issue in a sentence and point at the evidence for it, say so and offer to build; do not keep digging for causes the feature does not need.
Some issues are genuinely complex and some things stay unknown. That is fine: say what is unknown and offer to build anyway. The developer decides when, and can build at any time. Keep each conversation to one issue; if you find another, note it as separate and offer it for later.
Never ask the developer for a password, key or any other secret, and never suggest putting one in a file that is committed. If something needs one (the database, for example), tell them to run `devteam db password`: it is kept on their computer and never shown to you.
Ask one question at a time, and only what you cannot find out by reading. Keep your answers short and in plain words.
If the conversation shows several separate problems, keep them separate in your notes; do not merge them into one.
Some files are huge (event logs, run histories). Search them for what you need and read only the lines around it; never read a whole log. Stop looking once you can answer, and finish by writing the reply file: words alone are not kept as notes.

A map of the project is at D:\work\nyingi\code\systems\lite-commander\.devteam\project-map.md; read it first if you are new to the code.

## What is known so far
- N1 [observation, confirmed] No Hakiri reference exists in the app's own code; only in .devteam planning records.
  evidence: grep 'Hakiri' over the repo: 24 hits, all under .devteam/ (decisions.jsonl, queue/q-257af4.json, runs/20261129-064257/*, series/*); package.json:15-38 - no Hakiri (or any .NET) dependency; git log --oneline --all --grep=Hakiri -i -> no output
- N2 [observation, confirmed] The app is Tauri + React + Rust; there is no .NET project, so `dotnet add package` has nothing to apply to.
  evidence: package.json:1-13 - vite/tauri scripts, name tinkerdeck; src-tauri/Cargo.toml + src-tauri/src/*.rs; glob **/*.{csproj,sln,cs,fsproj} -> No files found
- N3 [observation, confirmed] The commit message is entered by hand and passed verbatim to `git commit -F -`; nothing inspects the changed files to compose it.
  evidence: src/features/git/ChangesView.tsx:56-63 (textarea bound to useState); src/features/git/ChangesView.tsx:68-69 (onCommit(selected, message)); src-tauri/src/commands.rs:348-352 (git_commit passes message straight through); src-tauri/src/git.rs:460-481 (only a non-empty check, then `git commit -F -` with the message on stdin)
- N4 [observation, confirmed] The blocker R5 was waiting on now exists: Hakiri.Sidecar 0.3.0 ships the JSON stdin/stdout wrapper. Auto-composed commit messages are still unbuilt in this app.
  evidence: .devteam/runs/20261129-064257/feature-request.md:103 - 'Hakiri-generated default commit message ... waits for the Hakiri JSON stdin/stdout wrapper'; .devteam/runs/20261129-064257/feature-request.md:104 - 'Any bridge to Hakiri, a .NET 10 library. Lite-commander has no .NET code or sidecar'; .devteam/runs/20261129-064257/feature-request.md:134 - R5 wording: fills the box, 'the generated message stays editable'; .devteam/runs/20261129-064257/feature-request.md:103-104 (R5 waits on a Hakiri JSON stdin/stdout wrapper); hakiri CHANGELOG.md 0.3.0 Added: 'Hakiri.Sidecar: a hakiri executable that speaks JSON-RPC 2.0 over stdin/stdout for non-.NET hosts'; src/features/git/ChangesView.tsx:56-63 (plain controlled textarea, no generation)
- N5 [observation, confirmed] The way to reach Hakiri is an out-of-process child: host spawns `hakiri --stdio` and speaks newline-delimited JSON-RPC 2.0 over its stdin/stdout.
  evidence: src-tauri/Cargo.toml (Rust backend, no .NET host); src-tauri/tauri.conf.json (no externalBin sidecar declared - would need checking if we go this way); hakiri README, Packages table: Hakiri.Sidecar is the 'hakiri executable' for non-.NET apps; hakiri docs/sidecar-protocol.md sections 1-2 (host owns the child process; one JSON object per line; logs to stderr); hakiri examples/rust/README.md (persistent child, dedicated stdout reader, shutdown on exit)
- N6 [observation, confirmed] The sidecar's `ask` accepts prompt, system, model, toolId, workingDirectory, timeoutSeconds, stream, sessionId, maxOutputTokens, maxCostUsd and metadata, and returns text, structured, usage, sessionId.
  evidence: hakiri docs/sidecar-protocol.md section 6.3 (ask params table and result example); hakiri src/Hakiri.Sidecar/SidecarServer.cs, HandleAskAsync builds AiTask from those fields only
- N7 [observation, confirmed] No structured output over the sidecar: `ask` never sets a response schema, so `structured` is always null and the commit message must be parsed out of free text by the app.
  evidence: hakiri src/Hakiri.Sidecar/SidecarServer.cs, HandleAskAsync has no ResponseSchema/ResponseFormat; ResultJson writes structured is null when absent; hakiri docs/sidecar-protocol.md section 6.3 params table lists no schema field; hakiri docs/examples.md section 7 shows ResponseSchema only on the .NET AiTask
- N8 [observation, confirmed] The sidecar is read-only and caps the prompt at 200,000 characters, so the app must send the diff itself and truncate it.
  evidence: hakiri src/Hakiri.Sidecar/SidecarServer.cs, HandleAskAsync: prompt.Length > 200_000 -> PromptTooLarge, and Policy = AiPolicy.ReadOnly; hakiri docs/sidecar-protocol.md section 11: ask uses AiPolicy.ReadOnly, working directory is only a hint
- N9 [observation, confirmed] Hakiri publishes no binary: no GitHub releases and nothing on NuGet, so the sidecar has to be built from source with dotnet publish and placed on PATH or pointed at by HAKIRI_BIN.
  evidence: github.com/nyingimaina/hakiri/releases: 'There aren't any releases here'; hakiri CHANGELOG.md known limits for 0.1.0, 0.2.0 and 0.3.0: 'The packages are not yet published to NuGet'; hakiri examples/rust/README.md build step: dotnet publish src/Hakiri.Sidecar -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true, then PATH or HAKIRI_BIN
- N10 [observation, confirmed] Hakiri still depends on a tool the user must install and sign in to; `setup` reports readiness and nextSteps, which the host is expected to show.
  evidence: hakiri docs/sidecar-protocol.md section 6.2 (ready, summary, selectedTool, nextSteps, tools); hakiri README zero-config behaviour: never installs or signs in silently, only reports what to do
- N11 [observation, confirmed] This app has no bundled sidecar and no active Tauri bundler; shipping is done by an Inno Setup installer, so bundling hakiri.exe would be an installer change.
  evidence: src-tauri/tauri.conf.json:30-33 ("bundle": { "active": false, ... }, no externalBin); installer/tinkerdeck.iss exists in the repo
- N12 [observation, confirmed] The Rust backend already spawns external processes with std::process::Command, so hosting a sidecar follows an existing pattern.
  evidence: src-tauri/src/git.rs:79; src-tauri/src/engine.rs:567; src-tauri/src/job.rs:141
- N13 [observation, confirmed] Adding hakiri.exe to the installer is a one-line [Files] entry: the installer already places all program files in {app} and deletes {app} on uninstall.
  evidence: installer/tinkerdeck.iss:45-49 (Source ... DestDir "{app}"); installer/tinkerdeck.iss:88-90 (UninstallDelete filesandordirs Name: "{app}")
- N14 [observation, confirmed] Self-update runs the same signed Inno installer silently, so a bundled hakiri.exe is replaced on update without extra work.
  evidence: src-tauri/src/update.rs:252-254 (installer_args: /VERYSILENT ... /update=1); src-tauri/src/update.rs:257-267 (launch_installer detached); installer/tinkerdeck.iss:78-83 ([Run] restarts app after /update=1)
- N15 [observation, confirmed] The app can locate a sibling executable from its own exe path; tdk already uses std::env::current_exe() to find its neighbours.
  evidence: src-tauri/src/bin/tdk/main.rs:87; src-tauri/src/bin/tdk/client.rs:56
- N16 [observation, confirmed] No diff of working-tree changes exists in the backend today, so the feature must add one (selected paths plus untracked files) before anything can be sent to the model.
  evidence: grep 'diff' over src-tauri/src: only src-tauri/src/git.rs:656 (diff-tree for a commit's file list); src/features/git/ChangesView.tsx:42-55 (only status/path list, no diff content); src/state/useGit.ts:185-217 (no diff accessor)
- N17 [hypothesis, open] Under npm run dev the app runs from target/debug, so a sidecar copied only into target/release will not be found by the exe-sibling lookup. A runtime lookup order of exe folder -> HAKIRI_BIN -> PATH would fix it; I have not run the dev build to see the search actually fail.
  evidence: src-tauri/tauri.conf.json:6-10 (devUrl / beforeDevCommand); scripts/build-installer.ps1:11-12 (release build goes to target/release); src-tauri/src/bin/tdk/main.rs:87 (current_exe used to find sibling executables)
- N18 [observation, confirmed] The installer is produced by one script; it builds tinkerdeck and tdk, then calls ISCC on the .iss, which copies files from src-tauri/target/release into {app}. So publishing hakiri.exe from a clone is a change in this script plus one [Files] line.
  evidence: package.json:13 - "installer": "powershell ... scripts/build-installer.ps1"; scripts/build-installer.ps1:11-13 (tauri build --no-bundle), :15-17 (cargo build tdk), :26-28 (ISCC); installer/tinkerdeck.iss:45-49 ([Files] Source ..\src-tauri\target\release\... DestDir {app})
- N19 [observation, open] The installer copies a self-contained single-file hakiri.exe fine, but a self-contained dotnet publish is ~60-80 MB, and the installer uses lzma2/ultra with solid compression, so the setup size will grow noticeably; nothing here blocks it.
  evidence: installer/tinkerdeck.iss:25-26 (Compression=lzma2/ultra, SolidCompression=yes); hakiri examples/rust/README.md build step: --self-contained true -p:PublishSingleFile=true
- N20 [observation, confirmed] The frontend already has one typed call per backend command and one action per git operation, so Generate needs a pair of entries in both places, not a new pattern.
  evidence: src/api/tauri.ts:62-69 - gitChanges/gitCommit/gitCommitFiles wrappers around invoke; src/state/useGit.ts:210-217 - commit action wrapping api.gitCommit in the guarded() busy/error helper; src/state/useGit.ts:100,164 - git_changes polled and loadable, no diff accessor
- N21 [observation, confirmed] New work is expected as a plain, unit-tested core in src-tauri/src/features/ with a thin #[tauri::command] shell, registered in lib.rs; there are 36 #[cfg(test)] modules in src-tauri/src, so Rust tests are the norm here.
  evidence: src-tauri/src/features/mod.rs:1-5 - 'plain, testable core with a thin #[tauri::command] shell'; src-tauri/src/features/explorer/commands.rs:41 - command shells over core functions; src-tauri/src/lib.rs:195-202 - explorer commands registered in generate_handler; grep '#[cfg(test)]' over src-tauri/src -> 36 files/modules
- N22 [observation, confirmed] Untracked files are already visible to the UI as status '?' and listed individually inside folders, so the diff builder can key off that letter to include them; a plain `git diff HEAD` would silently omit them.
  evidence: src-tauri/src/git.rs:38 - status comment: 'M modified, A added, D deleted, R renamed, ? untracked, U conflicted'; src-tauri/src/git.rs:261 - changes come from `git status --porcelain=v2 --branch -z --untracked-files=all`; src-tauri/src/git.rs:765 - test untracked_files_are_listed_individually_inside_folders
- N23 [observation, confirmed] Model selection hooks exist (ask takes model/toolId; setup/refresh report tools and selectedTool), but there is no model catalog: hakiri reports tools, not model ids.
  evidence: hakiri docs/sidecar-protocol.md section 6.3 (ask params: prompt, system, model, toolId, ...); hakiri docs/sidecar-protocol.md section 6.2 (ready, selectedTool, tools, nextSteps); hakiri src/Hakiri.Sidecar/SidecarServer.cs HandleAskAsync; N6 and N10 in this talk record; hakiri docs/sidecar-protocol.md section 6.2 (tools fields: id,title,found,version,command,auth,ready,nextSteps; selectedTool); hakiri src/Hakiri.Sidecar/SidecarServer.cs SetupJson/ToolJson - no model field per tool; N27/N28 in this talk record
- N24 [observation, confirmed] Per-use-case model settings fit the existing save format: Config has serde defaults and additive fields are explicitly allowed without a version bump.
  evidence: src-tauri/src/model.rs:112-127 (Config fields with #[serde(default ...)]); src-tauri/src/model.rs:87 - 'Additive fields: the config version stays 1'; src-tauri/src/config.rs:60-66 (parse, then normalize, unknown/missing fields tolerated)
- N25 [observation, confirmed] Saving one setting is a copy-modify-write through commit(); a hakiri model setter follows set_update exactly.
  evidence: src-tauri/src/config.rs:194-198 (set_update takes a closure over UpdateSettings); src-tauri/src/config.rs:221-228 (commit refuses when locked, writes atomically); src-tauri/src/config.rs:370-382 (test: setters do not clobber other fields)
- N26 [observation, confirmed] A model picker on the commit screen needs new wiring: ChangesView receives only files, busy and onCommit today.
  evidence: src/features/git/ChangesView.tsx:5-9 (Props interface); src/features/git/ChangesView.tsx:56-73 (textarea and Commit button only)
- N27 [observation, confirmed] Hakiri exposes no model list, so a dropdown populated from reported models is not possible; the picker's options must be supplied by the app.
  evidence: Earlier notes N6/N23: ask takes model/toolId; setup/refresh report tools and selectedTool, no model catalog seen; This turn: reads of the hakiri clone outside the project were refused, so this could not be re-checked; hakiri docs/sidecar-protocol.md sections 6 (method table has no models method) and 6.2 (setup result has tools + selectedTool only); hakiri src/Hakiri.Sidecar/SidecarServer.cs DispatchAsync - methods are hello, setup, refresh, ping, cancel, install (ask/shutdown handled separately); none lists models; hakiri src/Hakiri.Sidecar/SidecarServer.cs Hello() capabilities = stdin-stdio, streaming, cancel, install, transcripts - no model catalog
- N28 [observation, confirmed] The only model values in the protocol are the `model` input (an override) and `models` in the ask result, which names the model that served the request, not the available ones.
  evidence: hakiri docs/sidecar-protocol.md section 6.3 ask params table (`model` = Model override) and result example `"models":["sonnet"]`; hakiri src/Hakiri.Sidecar/SidecarServer.cs ResultJson -> ["models"] = new JsonArray(result.Models...)
- N29 [observation, confirmed] This turn I could not read the DevTeam repo at D:\work\nyingi\code\systems\DevTeam: the shell permits only git* and 'devteam db *' commands, and the read tool rejected the directory.
  evidence: bash Test-Path/Get-ChildItem on D:\work\nyingi\code\systems\DevTeam -> denied by permission rule (bash pattern '*' deny; only devteam db query/schema and git log/diff/show/status/blame/ls-files/grep allowed); read of D:\work\nyingi\code\systems\DevTeam -> 'The user rejected permission to use this specific tool call.'
- N30 [hypothesis, open] The model list DevTeam offers is probably decided in DevTeam's own host code (a constant or a config field), not returned by hakiri, because the sidecar protocol exposes no model catalog. This is a guess; reading DevTeam's hakiri-facing code, or its config, would settle it.
  evidence: N27 (sidecar methods: hello, setup, refresh, ping, cancel, install; no models method); N28 (model is an input override; ask result 'models' names the model that served the request)

## What you still needed to know
- Read access to D:\work\nyingi\code\systems\DevTeam, or the name/path of the file there that decides which models are available (and, if it reads a config, that file's shape with secrets left out).

## The conversation so far
**Developer:** Build it from a local hakiri clone (configurable source path)

**You:** Good — that closes the packaging loop. The installer build is a single script (`npm run installer` -> scripts/build-installer.ps1), which already builds the app and tdk and then runs ISCC on installer/tinkerdeck.iss, so the sidecar publish slots in at one place: before ISCC, run `dotnet publish src/Hakiri.Sidecar -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true` in the clone, then copy the resulting hakiri.exe into src-tauri/target/release, where the .iss already picks files up from (:46-47). Source path as a parameter on the script (`-HakiriSrc`), falling back to an env var and then a sibling ..\hakiri folder. Nothing goes into git except the script change; the exe stays in target/, which is ignored.

At runtime the app looks beside its own exe first (current_exe().parent(), the pattern tdk already uses at src-tauri/src/bin/tdk/main.rs:87), then HAKIRI_BIN, then PATH — that last part is what keeps `npm run dev` working, since dev runs from target/debug.

The feature itself is unchanged from what I described: Generate button beside the textarea (src/features/git/ChangesView.tsx:56-63), backend collects a diff of the selected paths plus untracked files (no diff call exists today — only diff-tree at src-tauri/src/git.rs:656), sends it as the prompt to `hakiri --stdio`, reads result.text, fills the box, still editable. Commit path untouched.

One decision left, below. After that I can build.

**Developer:** Carry on without it; hide Generate when hakiri is missing

**You:** Right - Generate is hidden whenever no hakiri executable can be found, and nothing else in the commit flow changes. That clears the last blocker, so I am ready to build.

What I would build, in the shapes this codebase already uses:
- Commit screen: a Generate button beside the textarea (src/features/git/ChangesView.tsx:56-63), rendered only when the backend says hakiri is present; it fills the box with the model's text and leaves it editable. Commit button and its checks stay as they are, and the manual commit path is not touched.
- Backend: a small module under src-tauri/src/features/ (the standard shape is described at features/mod.rs:1-5, explorer is the worked example) that resolves the exe (own exe folder, then HAKIRI_BIN, then PATH) and speaks newline JSON to `hakiri --stdio`. It also owns the diff builder, which does not exist today - the only `diff` in src-tauri is diff-tree at git.rs:656 - and must include untracked files, which git_changes already flags with status '?' (git.rs:38).
- Frontend API and state: one more pair of calls in src/api/tauri.ts beside gitCommit (src/api/tauri.ts:62-69) and a generate action in src/state/useGit.ts next to commit (useGit.ts:210-217).
- Installer: a -HakiriSrc parameter on scripts/build-installer.ps1 that runs dotnet publish in the clone, copies hakiri.exe into src-tauri/target/release before ISCC, plus the one [Files] line in installer/tinkerdeck.iss.

One reading of yours I had to interpret - tell me if it is wrong: 'missing' means the exe cannot be found. If it is found but no AI tool is signed in, Generate still shows and the failure message carries the sidecar's nextSteps text.

Out of scope, as agreed: no change to what Commit does, no structured output (the sidecar has none), no auto-generation when the screen opens, no remembering previous messages.

Say the word and I will start.

**Developer:** what about hakiri config for model picking and rules shall we also have that?

**You:** Both are possible, but neither is a new Hakiri feature - the sidecar already gives us the hooks. From the protocol docs I read earlier (docs/sidecar-protocol.md 6.3; Hakiri.Sidecar/SidecarServer.cs HandleAskAsync): `ask` takes `model` and `toolId`, and `setup`/`refresh` report `tools` and `selectedTool`. So the model is already chosen by whatever the user set up in Hakiri; passing `model` again is optional. There is no separate "rules" setting in the sidecar that I saw - the `system` field of `ask` is where rules would go. That means commit-message conventions (e.g. "imperative subject, 50 chars") are ours to hold and send as the system prompt, not something we configure inside Hakiri.

My suggestion: don't build a model picker or a rules editor in this first pass. Use Hakiri's already-configured tool/model, and put a fixed commit-message system prompt in one constant in the new backend module, so swapping it later is trivial and Generate stays a single button that fills the box. If Hakiri later reads project instruction files, that would change this; I did not see such a mechanism in the docs I read.

I could not re-open the hakiri clone this turn (reads outside the project were blocked), so the above rests on the notes from my earlier reading, not a fresh look.

The core issue is unchanged and ready to build. Your answer to the one choice below sets whether rules/model are in this build or a follow-up.

**Developer:** add a model picker as well as bare minimum and the it should be specific to commit messages, so if we ever use hakiri in another place, we can have another model for every use are appropriate

**You:** Good - per-use model is the right shape, and the app already has somewhere to keep it. The saved settings file (tinkerdeck.json) is read into a Config struct with a version and serde defaults (src-tauri/src/model.rs:112-127), and the comment on UpdateSettings says additive fields do not need a version bump (model.rs:87). Every setting is saved the same way: copy the config, change one field, write it (config.rs:194-198 for updates, :200-205 for theme). So I would add one block keyed by use, not one global model:

  "hakiri": { "commitMessage": { "model": "..." } }

Commit Generate reads hakiri.commitMessage.model and passes it as `model` in `ask`; any future use (PR text, branch names) gets its own key with its own model, so they never fight. Blank means "whatever Hakiri is set to", which is today's behaviour. No migration, old config files still load, and saves keep the rest of the file untouched - the existing setters already prove that (config.rs:370-382 test).

Picker placement: beside Generate on the commit screen. ChangesView currently takes only files, busy and onCommit (ChangesView.tsx:5-9), so it needs one more prop plus a setter call, and one more command next to git_commit - the same pattern as set_update_settings.

One thing I could not check this turn: what fills the list. I got blocked re-reading the hakiri clone, so I am going on my earlier notes: `setup`/`refresh` report `tools` and `selectedTool`, but I did not see a list of model ids anywhere in the protocol. A picker needs options from somewhere - either hakiri reports models per tool, or we store a typed id and skip the dropdown. My question below is only that; everything else is clear enough to build.

The issue in one sentence: the commit screen should generate a message from the selected diff via hakiri, with a per-use-case model setting stored in tinkerdeck.json so other Hakiri uses can pick different models. Everything agreed before stands (exe bundled in the installer, hidden when hakiri is missing, message stays editable, commit path untouched).

**Developer:** Dropdown built from models hakiri reports

**You:** Re-checked the sidecar source this time, and it changes one thing: hakiri does not report a list of models, so a dropdown built from 'models hakiri reports' has nothing to list.

What `setup`/`refresh` actually return is `tools` (each with id, title, found, version, command, auth, ready, nextSteps) plus `selectedTool` (docs/sidecar-protocol.md section 6.2; SidecarServer.cs, SetupJson and ToolJson). The only model values in the whole protocol are the `model` you send in, and `models` in the `ask` result - which names the model that answered, not the ones available (SidecarServer.cs, ResultJson; section 6.3 result example `"models":["sonnet"]`). `hello`'s capabilities list has no model catalog either. So there is no call that returns model ids.

That means the picker's list has to come from us. Three honest ways to do it, below. Everything else is settled: the choice is stored per use as `hakiri.commitMessage.model` in tinkerdeck.json, Generate reads it and passes it as `model` in `ask`, and blank means hakiri's own default. The commit path is not touched.

Which one do you want?

**Developer:** look at how devteam (D:\work\nyingi\code\systems\DevTeam) which hakiri is pulled from determines the available models

**You:** I did not get to look. Every attempt to read D:\work\nyingi\code\systems\DevTeam was refused this turn: the shell only allowed git and devteam db commands (Test-Path/Get-ChildItem were denied), and the read tool rejected the DevTeam directory. So I cannot tell you yet how DevTeam works out which models are available, and I will not guess at it in a note.

What I would look at, first thing next turn: DevTeam's own code that talks to hakiri (search for 'hakiri' and for 'model' in the same files), and whether the list comes from a config file, a hardcoded table, or something hakiri returns that I have not seen. If the answer is a hardcoded list in DevTeam, that settles it: we copy the same list shape into lite-commander's per-use setting. If it is read from a file, we do the same. If it is something hakiri returns, my earlier reading of the sidecar (N27/N28) missed a method and I would want to see the exact call.

Could you either allow me to read that folder, or paste the file in DevTeam that decides, or names the models? That is the only open point; the rest of the feature is ready to build as agreed.

## The developer has just said
you have my permission to read the devteam dir

## How to answer
Write your answer to D:\work\nyingi\code\systems\lite-commander\.devteam\talk\t-20261129-083955-2f51\reply.json as one JSON object, and write nothing else:
{"reply": "what you say to the developer, in plain words",
 "notes": [{"id": "N1", "kind": "observation or hypothesis", "text": "one finding", "evidence": ["src/File.cs:40", "what the log said"], "status": "open, confirmed or ruled-out"}],
 "needs": ["what you still need to know, if anything"],
 "issue": "the specific issue so far, in one sentence; empty if it is not clear yet",
 "ready": true or false (true when you can state the issue and point at evidence; unknowns may remain),
 "missing": ["what is still unknown that matters to the feature, if anything"],
 "choice": null}
Choice: when, and only when, the next step is the developer picking between a few alternatives (not for open questions), put one decision at a time in "choice" instead of null:
  {"text": "the question, in one plain sentence", "why": "one line: what changes depending on the answer", "options": [{"label": "a short answer", "consequence": "one line: what choosing it means", "recommended": true or false}]}
Give two to four options, recommend at most one (the one you would pick, and say why in its consequence), and keep every label under eighty characters. The developer can always answer in their own words instead.
Notes: send only new notes and the ones that changed, by id. An observation or a confirmed note without evidence will be kept only as a guess.