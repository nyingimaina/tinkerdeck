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
- N1 [observation, confirmed] There is no browser pane in the app; a workspace is a name, root and terminals only.
  evidence: src/state/model.ts:33-41; src/App.tsx:932-1059; .devteam/project-map.md feature list has no browser feature
- N2 [observation, confirmed] The only web content today is the inert file Preview: sandboxed html iframe or blob-sourced PDF/image.
  evidence: src/features/editor/PreviewPane.tsx:115; src/features/editor/PreviewPane.tsx:86; BRS-app-launcher.md:357
- N3 [observation, confirmed] The app CSP permits frames only from blob:, so an iframe to http://localhost is blocked as things stand.
  evidence: src-tauri/tauri.conf.json:26
- N4 [observation, confirmed] The existing pattern for terminals is keep-mounted-and-CSS-hide, which preserves state but does not offload CPU or network.
  evidence: src/features/terminals/TerminalHost.tsx:26-28; src/features/terminals/TerminalHost.tsx:133; src/App.tsx:1008-1035
- N5 [hypothesis, ruled-out] The destroy-vs-restore conflict no longer binds: the developer only needs URL, back/forward and a fresh reload, not form fields or scroll, so destroying and rebuilding is acceptable.
  evidence: src-tauri/tauri.conf.json:26; src/features/editor/PreviewPane.tsx:115; would be wrong if the pane used a native child webview that evals JS in its own top-level document; developer: 'URL, back/forward history, and a fresh reload'; src/features/editor/PreviewPane.tsx:115 is an inert sandboxed iframe and is not the target
- N6 [observation, confirmed] App is Tauri 2 with only dialog and single-instance plugins; the webview API is in core so no plugin is strictly required, but native child-webview create/destroy is new Rust work in this repo.
  evidence: package.json:24-26; src-tauri/Cargo.toml:29-31; package.json:25-26; src-tauri/Cargo.toml:28-31
- N7 [hypothesis, ruled-out] The 'form context' ambiguity is resolved: the developer meant former context (where they were), not literal HTML form fields, because the required state is URL + history + reload only.
  evidence: developer wording in prompt.md:28; no form-state handling exists in the current preview code; developer: 'Any website, like a normal browser'; prompt.md:28; developer: 'URL, back/forward history, and a fresh reload'; developer earlier: 'Any website, like a normal browser'
- N8 [observation, confirmed] The pane is meant to show arbitrary websites, not the workspace dev server, which rules out the small dev-server preview and forces a real browser surface.
  evidence: developer: 'Any website, like a normal browser'
- N9 [observation, confirmed] For arbitrary sites the restore scope is now explicitly URL + back/forward + a fresh load; in-page SPA/form state is accepted as lost, so a destroy-and-rebuild design is viable.
  evidence: no state-snapshot mechanism exists in the repo; src/features/editor/PreviewPane.tsx:115 is a sandboxed inert iframe; Chrome memory-saver behaviour: discarded tabs reload, unsaved form input is lost; developer: 'URL, back/forward history, and a fresh reload'; no state-snapshot mechanism exists in the repo; src/features/editor/PreviewPane.tsx:115 is a sandboxed inert iframe
- N10 [hypothesis, open] An arbitrary untrusted site rendered inside the app needs to be isolated from Tauri IPC and privileged bridges; the current code has no browser surface, so this is unaddressed but should be a stated boundary of the feature.
  evidence: src-tauri/tauri.conf.json:12-28; no browser/webview feature in .devteam/project-map.md
- N11 [observation, confirmed] Embedding a child webview in the existing window needs Tauri's `unstable` feature; this repo enables no features, so Cargo.toml must change and the create/destroy calls are new Rust work.
  evidence: docs.rs tauri 2.13 WebviewBuilder: 'Available on crate feature unstable only'; src-tauri/Cargo.toml:29: tauri = { version = "2", features = [] }; docs.rs WebviewBuilder example uses window.add_child(...)
- N12 [observation, confirmed] Tauri's background_throttling (which can suspend/unload a hidden view) is unsupported on Linux/Windows/Android per the docs, and this is a Windows app, so OS-level suspension cannot be the offload; the webview must be destroyed.
  evidence: docs.rs tauri WebviewBuilder::background_throttling: 'Linux / Windows / Android: Unsupported'; src-tauri/Cargo.toml:46-54 targets cfg(windows) with windows-sys
- N13 [hypothesis, open] Destroying the webview discards its native back/forward stack; restoring it means recording URLs (on_navigation, plus an injected listener for SPA pushState) and replaying them as fresh loads, so back/forward works but is not an in-memory history step. Would be wrong if a destroyed-and-recreated child webview could be handed an external history stack.
  evidence: docs.rs tauri WebviewBuilder::on_navigation fires on navigation but the docs describe it as navigation, not pushState; no history-persistence API appears in the WebviewBuilder docs.rs method list
- N14 [observation, confirmed] Tauri capabilities can be scoped to specific webviews by label, so the browser webview can be given no IPC permissions, keeping an untrusted site away from Tauri commands.
  evidence: Tauri config docs Capability: 'webviews ... List of webviews that are affected by this capability'; src-tauri/tauri.conf.json:12-28 has a single main window and no browser webview today
- N15 [observation, confirmed] Leaving a workspace is a single choke point: openApp calls L.selectApp and switches the view, so the grace timer for the outgoing workspace can be started/cancelled there.
  evidence: src/App.tsx:585-605; src/state/useLauncher.ts:230
- N16 [observation, open] With the trigger fixed to 'workspace switch + grace delay', the only unanswered parameter is the grace length; it does not change the design, only the timer value.
  evidence: developer: 'When you leave that workspace, after a short grace delay'
- N17 [observation, confirmed] Tauri renders with the OS webview; on Windows that is WebView2 (Edge/Chromium), not Gecko.
  evidence: https://v2.tauri.app/reference/webview-versions/ - 'Tauri uses WebView2 which is based on Microsoft Edge and therefore Chromium.'; src-tauri/Cargo.toml:46 [target.'cfg(windows)'] windows-sys; src-tauri/tauri.conf.json:14 single main window, productName Tinkerdeck
- N18 [observation, confirmed] Firefox add-ons target Firefox's engine and cannot run in WebView2, so an embedded Tauri pane plus Firefox plugins is not achievable.
  evidence: https://v2.tauri.app/reference/webview-versions/ - WebView2 is Chromium-based; src-tauri/Cargo.toml:28-31 - only tauri, dialog and single-instance deps; no extension/add-on loader
- N19 [hypothesis, open] I believe there is no supported way to embed desktop Gecko in another Windows app (GeckoView is Android-only; desktop Gecko embedding was retired); a Firefox-backed pane would mean driving an external Firefox, not embedding it.
  evidence: https://v2.tauri.app/concept/architecture/ - WRY supports WebView2 / WKWebView / WebKitGTK / Android WebView, no Gecko; would be wrong if a current, supported desktop Gecko embedding API exists
- N20 [hypothesis, open] Basic chrome is buildable as HTML above the child webview, with the URL field driven by navigation events; it cannot overlap the native webview, and pushState steps need an injected listener.
  evidence: N13 - on_navigation vs pushState gap; child webviews render as a native layer positioned by bounds over the page
- N21 [observation, confirmed] The developer dropped the Firefox add-on requirement; the pane stays a native Tauri child webview on WebView2/Chromium, so no Gecko or extension support is in scope.
  evidence: developer: 'Browser pane first, no Firefox add-ons'; https://v2.tauri.app/reference/webview-versions/ - Tauri uses WebView2, Chromium-based; src-tauri/Cargo.toml:46 [target.'cfg(windows)']
- N22 [observation, confirmed] Home currently renders as a separate group after every workspace, with its own top border and margins, not as a row inside the workspace list.
  evidence: src/features/apps/SidebarWorkspaces.tsx:146-177; src/features/apps/Sidebar.module.css:28-33
- N23 [observation, confirmed] The bottom placement is deliberate and encoded in tests: the suite is named 'the bottom Home row' and R6 asserts Home sits below the last workspace's Files row.
  evidence: src/features/apps/Sidebar.explorer.test.tsx:420; src/features/apps/Sidebar.explorer.test.tsx:436-442
- N24 [observation, confirmed] In the collapsed rail Home is already the first button before the workspaces, so the expanded list is inconsistent with the rail.
  evidence: src/features/apps/Sidebar.tsx:186-190; src/features/apps/Sidebar.tsx:191-202
- N25 [observation, confirmed] Home already has workspace-row anatomy (chevron, name, Files body, selected highlight), so 'pseudo workspace' needs movement and de-styling, not new structure.
  evidence: src/features/apps/SidebarWorkspaces.tsx:151-176; src/features/apps/Sidebar.explorer.test.tsx:425-429
- N26 [observation, confirmed] There is an unused .homeRow CSS block left over in the sidebar stylesheet; no component references styles.homeRow.
  evidence: src/features/apps/Sidebar.module.css:88-102

## What you still needed to know
(nothing)

## The conversation so far
**Developer:** Any website, like a normal browser

**You:** Then the iframe route is out. Arbitrary sites refuse to be framed (X-Frame-Options / frame-ancestors), and the app CSP only allows frame-src blob: (src-tauri/tauri.conf.json:26). The workable route is a native Tauri child webview per workspace. Tauri 2 is already here (package.json:25, src-tauri/Cargo.toml:28-31); the webview itself needs no extra plugin, but wiring create/destroy is new Rust work.

Now be honest about "offload + restore". To actually free CPU, memory and network you must destroy the page. Even Chrome, when it discards a tab to save memory, reloads the URL and drops typed form fields and in-page app state; it restores the tab, not the exact page. A native webview beats an iframe because we can inject JS into its own document to snapshot scroll and field values before destroy, but on arbitrary sites the app's internal state (an SPA mid-flow, a logged-in session partway through) still resets on reload. So "beautifully reloads their former context" should mean URL + back/forward + a pleasant reload, optionally scroll; it should not promise the page exactly as it was.

Two things I would keep separate from this feature: (1) security — an arbitrary website inside the app must be treated as untrusted and given no path to Tauri commands; (2) when offload fires — on blur, on tab hidden, or after idle. Neither blocks building, but both need a decision.

I'll read "offload" as: the page stops using CPU, memory and network. If that is right, the one thing I still need is how much must come back on wake-up:

**Developer:** URL, back/forward history, and a fresh reload

**You:** Good - that scope is what makes real offload possible. If only the URL, back/forward and a fresh load have to survive, we can destroy the webview and rebuild it; we do not need to snapshot form fields or scroll. Lazy-create it on first visit, destroy it on the trigger, recreate at the saved URL.

The route is a native Tauri child webview, not an iframe: arbitrary sites refuse framing, and the app CSP only allows frames from blob: (src-tauri/tauri.conf.json:26). That is new Rust work - Tauri's child-webview builder is behind its `unstable` feature and this repo enables no features (src-tauri/Cargo.toml:29, `features = []`). One thing I confirmed: Tauri's background-throttling option, which can suspend or unload a hidden view, is not supported on Windows (docs.rs tauri WebviewBuilder::background_throttling), so we cannot lean on the OS to free it. Destroy is the offload.

The honest limitation: a recreated webview starts with empty history. We can record navigations and keep an app-level back/forward list, so Back and Forward still work, but after a wake each is a fresh load of that URL rather than the browser's in-memory step, and SPA pushState steps may be missed unless we inject a listener. Since you already accept a fresh reload, that fits - I just do not want to promise it feels identical to normal history.

Kept outside this feature and noted separately: an arbitrary site is untrusted, so the browser webview should get no Tauri permissions (capabilities can target specific webviews); and this is a new pane, not the existing inert file Preview.

One decision I still need: when exactly to destroy it.

**Developer:** When you leave that workspace, after a short grace delay

**You:** Good, that settles the trigger. In this codebase "leaving a workspace" is concrete: the switch goes through openApp, which calls L.selectApp for the newly opened workspace (src/App.tsx:585-605). So the browser for the workspace being left can start a grace timer there; if you come back to that same workspace before it fires, cancel it; when it fires, destroy the webview and keep the recorded URL. Recreating it when you return is a fresh load at the saved URL, with app-level back/forward, exactly the scope you set.

I would default the grace to about 60 seconds and make it a setting later - long enough that a quick hop between two workspaces does not tear down and rebuild the page each time, short enough that offload actually happens while you are away. Nothing else is blocked by that number.

So the issue, stated plainly: add a per-workspace browser pane backed by a native Tauri child webview (not an iframe; arbitrary sites refuse framing and the app CSP allows frame-src blob: only, src-tauri/tauri.conf.json:26), lazy-created on first visit, destroyed after a grace delay once you switch away from that workspace, and recreated at its saved URL on return, with back/forward served from an app-level URL list.

Separate, not part of this build: the untrusted site must get no Tauri permissions (capabilities can be scoped per webview), and this is a new pane, not the existing inert file Preview (src/features/editor/PreviewPane.tsx:115).

Want me to build it? The one thing I would not promise is that a recreated SPA lands mid-flow, because a fresh reload is a fresh reload - you already accepted that.

**Developer:** shall users get an address bar and attendant basic browser chrome? Also i would want the browser to be gecko based so i can bring all my firefox plugins

**You:** Two answers.

Address bar: yes. Once people type arbitrary addresses, back / forward / reload / a URL field are the minimum, or the pane is a one-way door. With the native-webview design the bar is HTML drawn above the webview (the native layer paints over anything you overlap on it), and the URL has to be fed from navigation events because the pane cannot see pushState. Some plumbing, not a blocker.

Gecko: this is the hard one. Tauri does not use Gecko. On Windows it renders with WebView2, i.e. Edge/Chromium - the Tauri docs say it plainly ("Tauri uses WebView2 which is based on Microsoft Edge and therefore Chromium"), and this is a Windows Tauri 2 app (src-tauri/Cargo.toml:46). Firefox add-ons are built for Firefox's engine and do not load into WebView2. So "a browser in the workspace that runs my Firefox plugins" cannot be built on the Tauri webview. As far as I know there is no supported way to embed desktop Gecko into another app either (GeckoView is Android-only; desktop Gecko embedding was retired) - that part is my belief, not something I read here, and you would know better if you have seen a live embedding API.

So this is not a small addition, it is a fork. Which do you want to keep?

**Developer:** Browser pane first, no Firefox add-ons

**You:** Understood: a plain browser pane, no Firefox add-ons. So the design stays as we said - a native Tauri child webview (WebView2/Chromium on this Windows app), not an iframe, with HTML chrome above it (address bar, back/forward, reload), lazy-created on first visit, destroyed after the grace delay once you switch workspace, and recreated at its saved URL with back/forward served from an app-level URL list.

Stated plainly, the issue is: add a per-workspace browser pane backed by a native Tauri child webview, with an address bar and basic chrome, lazy-created, destroyed after a short grace once you leave the workspace, and recreated at its saved URL on return.

Evidence it is new work, not a tweak: there is no browser today (src/state/model.ts:33-41, src/App.tsx:932-1059); the only web content is the inert sandboxed preview (src/features/editor/PreviewPane.tsx:115) and the CSP allows frames only from blob: (src-tauri/tauri.conf.json:26). The child-webview builder needs Tauri's `unstable` feature and this repo enables none (src-tauri/Cargo.toml:29), so create/destroy is new Rust.

Two things stay outside this build: the untrusted site gets no Tauri permissions (capabilities can be scoped per webview), and the pane is separate from the existing file Preview. The only loose number is the grace delay - I suggested about 60 seconds; it does not change the design.

Want me to build it?

**Developer:** Also home in sidepane should not take up dedicated spaces as if forces the workspaces to share clumped space. Place home at top as psudo workspace

**You:** That is a second, smaller change, separate from the browser pane, so I am keeping them apart.

Right now Home is not in the workspace list at all. It is a separate group painted after every workspace, with its own top border and margins (.homeGroup, Sidebar.module.css:28-33; rendered last at SidebarWorkspaces.tsx:146-177). The comment there even says "One Home row below every workspace (R6)". So it takes a dedicated strip at the bottom, and everything above reads as one clump - what you are seeing.

The collapsed rail already does what you want: Home is the first button, before the workspaces (Sidebar.tsx:186-190). So this is making the expanded list match the rail.

It is mostly rearrangement, not new structure: Home already has workspace-row anatomy - chevron, name, Files row, same selected highlight (SidebarWorkspaces.tsx:151-176). Move that block above the workspaces map and drop the .homeGroup separator/margins so it is the first row of the same list. Keep its separate fold state (Collapse all must still not touch it, R8) and its kept-mounted explorer (R12).

One thing to know: the bottom position is deliberate and asserted by a test - describe("the bottom Home row ...") and "R6: exactly one Home row sits below the last workspace's Files row" (Sidebar.explorer.test.tsx:420, 436-442). So this is a requirement change, and that test must change with it; it is not a hidden bug.

Not part of this: the browser pane work, and any change to Home's own explorer behaviour. Separately, the browser pane issue is still ready to build whenever you want it.

I will take "top" as the first row inside the scrolling list unless you pick otherwise - want me to build it?

## The developer has just said
First row in the scrollable list, under Collapse all

## How to answer
Write your answer to D:\work\nyingi\code\systems\lite-commander\.devteam\talk\t-20261202-091755-2531\reply.json as one JSON object, and write nothing else:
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