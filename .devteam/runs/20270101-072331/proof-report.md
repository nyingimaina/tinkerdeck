# Proof report: Stop is offered in the dialog and the task strip only for work that can really… (and 2 more)

_Revision 2 of 3 · part of: Floating progress dialog on the existing task list (and 8 more)_

Run `20270101-072331` · pack `tauri-desktop-app` · Completed · 43m 26s · 13 agent session(s) · $5.97

Models used: claude-sonnet-5-6 (13 calls)

## Verdict

- Requirements with tests: **3 of 3**
- Automated checks: **14 of 15 passed**
- Open blocking findings: **0**
- Revision rounds used: 1 · decisions made: 4

**Not proven.** See the gaps below.

## Scope growth

The design's scope grew by 1 file(s) in 1 folder(s) during the run (1 allowed by a rule).

| Folder | Files |
| --- | --- |
| `src-tauri/tests` | 1 |

<details>
<summary>All 1 file(s)</summary>

- `src-tauri/tests/quality.rs` (allowed by a rule)

</details>

## Additions the design made

The requirements did not list these; the design needed them, and they were allowed:

- **A1: Listing more calls does not redraw the whole window** (serves R6): Many more short calls now pass through the task list, and today every change to it redraws the whole app. Allowed by arbiter: A2: You asked for a Stop button for workspace search in the progress dialog, and today the search window's dimmed background sits on top of that dialog, so the button could not be pressed without this change.
- **A2: The progress dialog can be clicked while workspace search is open** (serves R5): The search panel's backdrop covers the dialog, so its Stop button could never be pressed, and clicking there would close the search instead. Allowed by arbiter: A2: You asked for a Stop button for workspace search in the progress dialog, and today the search window's dimmed background sits on top of that dialog, so the button could not be pressed without this change.

## The design was cut into parts

The design was too big for one run, so the work is built as parts, one after the other:

- 2.0: R5 to R8
- 2.1: R5 to R8, part 2 of 2

## Ready to ship?

**Not ready: something is still broken.**

| Status | What was checked | Evidence |
| --- | --- | --- |
| Ready | The app compiles | The window was built and the Rust core compiled together into the desktop app, so the two halves fit. |
| Blocked | Automated tests and checks pass | These failed: tauri-rust-tests. |
| Ready | Every requirement has a test that names it | 3 of 3 requirements have a test. |
| Ready | No problems left open by review, QA or security | None open. 1 fixed along the way, 6 note(s) recorded. |
| Not proven | The tests run the code | No coverage report was produced, so nobody knows how much of the code the tests run. |
| Ready | Nothing was skipped | Every check that applies was run. |

_DevTeam 1.07.317_

## Browser journeys

**Not run:** this stack has no browser journeys. A real browser was not used on this build.

## Requirements → tests

| ID | Requirement | Tests |
| --- | --- | --- |
| R5 | Stop is offered in the dialog and the task strip only for work that can really be stopped: everything that has Stop today (including quality checks and asking Hakiri about a conflict), workspace search, and the writing of starting rules and stack rules. | r5_stopped_starter_writing_saves_no_rules_and_is_not_remembered (`src-tauri/tests/quality.rs`); A2: Stop in the dialog reaches the work and leaves the search panel open (`src/features/tasks/TaskDialog.test.tsx`); R5: offers Stop only where work can be stopped, and stops that task alone (`src/features/tasks/TaskDialog.test.tsx`); R5: Stop cancels the call, shows stopped only once it ends, and is asked again on the next open (`src/features/quality/QualityTab.test.tsx`); R5: a Stop that arrives too late shows the writing as finished (`src/features/quality/QualityTab.test.tsx`); trackTask (value, Stop, errors, failed answers, keys) (`src/shared/tasks/trackTask.test.ts`); R5, A2: Stop in the progress dialog stops the search and the open panel says so (`src/features/finder/WorkspaceSearch.test.tsx`); R5: a Stop that arrives just as the search finishes shows the matches, not a stopped search (`src/features/finder/WorkspaceSearch.test.tsx`); R5: closing the panel takes the search off the task list (`src/features/finder/WorkspaceSearch.test.tsx`); R5, R6: listing files is a task with no Stop, dropped when the panel closes (`src/features/finder/QuickOpen.test.tsx`); R5: checking for and installing an update are tasks that offer no Stop (`src/features/updates/updates.test.tsx`); R5, R6: searching, scanning and installing are tasks with no Stop, and only the latest list counts (`src/themes/useThemeFinder.test.tsx`); R5: starts the work at once, gives back its value, and offers Stop only when given one (`src/shared/tasks/trackTask.test.ts`); R5: a task the work marks stopped stays stopped when the answer arrives (`src/shared/tasks/trackTask.test.ts`) |
| R8 | Each running task in the bottom task strip shows an always-moving sign and its elapsed time. | R8: a single-batch task shows a moving sign and a counting time, a batched one its batch too (`src/features/tasks/TaskStrip.test.tsx`); R8: the counting time and the sign are kept from screen readers (`src/features/tasks/TaskStrip.test.tsx`); R8: a finished, failed or stopped task stops moving and stops counting (`src/features/tasks/TaskStrip.test.tsx`); R8: a strip-only task is listed without Show progress, and does not stand in its way (`src/features/tasks/TaskStrip.test.tsx`); R8: shows the same elapsed time as the strip for the same task (`src/features/tasks/TaskDialog.test.tsx`); R8: never lists a strip-only task (`src/features/tasks/TaskDialog.test.tsx`); R8: every view reads the same time, from one timer that stops with the last of them (`src/shared/tasks/elapsed.test.ts`); R8: a strip-only task leaves hidden tasks hidden, and a failed one leaves with the strip (`src/shared/tasks/trackTask.test.ts`); R8: drop takes away only the running task of that key and leaves no timer (`src/shared/tasks/trackTask.test.ts`) |
| A2 | The progress dialog can be clicked while workspace search is open. The search panel's backdrop covers the dialog, so its Stop button could never be pressed, and clicking there would close the search instead. | A2: Stop in the dialog reaches the work and leaves the search panel open (`src/features/tasks/TaskDialog.test.tsx`); A2: stacks above the search backdrop, also when docked and while a menu rule applies (`src/features/tasks/TaskDialog.test.tsx`); R5, A2: Stop in the progress dialog stops the search and the open panel says so (`src/features/finder/WorkspaceSearch.test.tsx`) |

## House rules

| Rule | Verdict | How |
| --- | --- | --- |
| PERF-001: Do no needless work and use only the memory, network, storage and startup time the feature needs: no repeated identical work, no loop over everything, no polling where an event exists, nothing loaded that is not shown, no unbounded read, query or cache, and everything opened (connection, listener, timer, file) is released. It must still behave when the data or the number of users is a hundred times larger. | passed | review |
| SEC-001: No secrets (passwords, API keys, tokens, connection strings) in source code or committed config. | passed | automated: No secrets in code |
| SCOPE-001: Only files inside the design's declared scope may change. | passed | engine: diff checked against design scope |
| TEST-001: Every requirement is proven by at least one test that names it. | passed | engine: build report validated |
| TAU-001: Rust code is formatted by rustfmt and passes clippy with warnings as errors (--all-targets). New and changed code adds no lint, and a lint is silenced only with a comment that says why. | passed | automated: Core: formatting, Core: lints (clippy, warnings are errors) |
| TAU-002: The window never calls the operating system directly. Every call into the Rust core goes through one typed module (src/api): features import functions from it, never invoke() or a @tauri-apps package themselves. | passed | automated: Screens ask the core through src/api only |
| TAU-003: Commands are thin. A #[tauri::command] function only translates: it reads its arguments, calls plain Rust in the feature or shared module, and maps the answer. The logic lives in ordinary functions that are tested without Tauri, a window or an app handle. | passed | review |
| TAU-004: The window has a content security policy (app.security.csp in tauri.conf.json), never null, and it allows only what the app needs: no remote scripts, no 'unsafe-eval'. | passed | automated: The window has a content security policy |
| TAU-005: Permissions are the fewest the app needs: each capability file names its windows (never "*") and lists specific permissions, no command-spawning permission (allow-execute, allow-spawn) without a scope that names the exact program, and no file or URL scope of "**" or "*". A new permission is a decision recorded in the design. | passed | automated: Permissions are small and specific |
| TAU-006: The Rust core does not panic: no unwrap(), expect(), panic!, todo! or unimplemented! in the app's source (tests are exempt). Errors are values: functions return Result with the app's own error type, and a command returns that error as text the window can show. | passed | automated: The Rust core does not panic |
| TAU-007: Nothing slow runs on the thread that serves the window: file, network, database and child-process work is async or on its own thread, and a child process the app starts is tracked and stopped when the app or its window closes (the whole process tree, never by program name). | passed | review |
| TAU-008: Everything that crosses between the window and the core is typed on both sides: Rust structs with serde on one side, a matching TypeScript type in src/api on the other, and the data is validated where it enters the core (paths, sizes, names), never trusted because the window sent it. | passed | review |
| TAU-009: No signing keys: the updater's private key, certificates and their passwords are never in the project (TAURI_SIGNING_PRIVATE_KEY with a value, a minisign secret key, a PEM private key). Only the public key may be committed. | passed | automated: No signing keys in the project |
| TAU-010: An updater, if there is one, trusts a signed manifest: HTTPS only, the public key built into the app, a version that is newer, and a download whose size and checksum are verified before anything is installed. Nothing installs without the person pressing the button. | passed | review |
| TAU-011: Behaviour is proven at three levels: Rust tests of the core's plain functions (in src-tauri/tests, no window needed), window tests of each screen in each of its states with the src/api module mocked, and a test of src/api itself against the shape of the Rust commands. Every new command, screen and rule has a test that fails without it. | FAILED | automated: Core: tests, Window: tests, with coverage (1 finding(s), 0 fixed) |
| TAU-012: The window is accessible and honest about state: every control has a text label or an accessible name, everything works by keyboard with a visible focus, colour is never the only signal, and every screen says what is happening when it is loading, empty or broken. | passed | review |
| TAU-013: The version is one number, kept in step in package.json, src-tauri/Cargo.toml and src-tauri/tauri.conf.json, and shown to the person in the window. A change that bumps one bumps all three. | passed | automated: One version number everywhere |
| TAU-014: Paths and processes work on every platform the app ships on: paths are built with Path and PathBuf (never joined with a slash or a backslash), nothing assumes a shell, a drive letter or a case-sensitive file system, and anything platform-specific sits behind #[cfg(...)] with a fallback. | passed | review |
| EFF-002: Build for data that grows a hundred times: no work in a render or an event handler that scales with the data (sorting, filtering, mapping huge arrays) without memoization; long lists are paged or virtualized; the core streams or pages big files and outputs instead of loading them whole; effects and listeners clean up. | passed | review |
| DEP-001: Adding, removing or upgrading a crate, an npm package, a Tauri plugin or a tool version is a decision with a reason recorded in the design. Prefer none; if one is needed, prefer a small, maintained one with a licence that allows shipping it. | passed | review |
| QUAL-001: No debugging leftovers (console.log, console.debug, debugger, dbg!) in the app's source. | passed | automated: No debugging leftovers |
| USR-001: For the frontend use the following npm i jattac.libs.web.zest-responsive-layout, npm i jattac.libs.web.zest-file-upload, npm i jattac.libs.web.zest-tabs, npm i jattac.libs.web.responsive-table, npm i jattac.libs.web.zest-textbox, npm i jattac.libs.web.zest-sidekick-menu, npm i jattac.libs.web.zest-button, npm i jattac.libs.web.overflow-menu, and npm i jattac-web-poller in preference of any other components or native ui elements that may perform the same function | passed | review |
| USR-002: For mobile and web apps when building screens and components or widgets, they must be mobile first but desktop aware and also should optimize for tablets as well. It is imperative that our ui while remaining DRY look custom-made for whatever screen it is rendering on, and take into account user interactions such as vsibility, font sizing and hit area | passed | review (1 finding(s), 0 fixed) |
| USR-003: we must never take shortcuts when it comes to performance, code quality, and security, such that we introduce technicl debt, code duplications, security vulnerabilities, slow inefficient code, or resource hogs and shitty bugs like memory leaks. Always assume deployment environments are lowest spec possible our app can run on, so we must always optimize for low resource usage and high performance | passed | review (1 finding(s), 0 fixed) |
| USR-004: when editing code that has already been merged into master, even in branches that have master as an ancestor, characterization tests must first be created to validate existing behaviour if what we are doing is meant to add onto existing behaviour so that we don't break code already deployed to production | passed | review |
| USR-005: # UI/UX, Form Intelligence, and Design System Standards | passed | review |
| USR-006: ## 1. User-Centred Interface Design  All applications with a user interface, including web and native applications, must provide a modern, friendly, helpful, intuitive, and professionally polished experience.  Design for users who may be unfamiliar with computers or inefficient at navigating interfaces, without assuming they lack intelligence. Interfaces must anticipate user needs, guide users through tasks, reduce unnecessary effort, and explain complexity when needed without being condescending or patronising.  ## 2. Intelligent Form Design  All forms must actively guide users through data entry while preserving their autonomy and control.  ### 2.1. Form Usability and Guidance  Apply established form-design best practices, including:  - Logical field ordering and clear visual hierarchy. - Appropriate input types, sensible defaults, and contextual placeholders where useful. - Automatic focus on the most logical control when a form appears. - Efficient keyboard navigation and predictable focus behaviour. - Inline validation, actionable error messages, and clear indications of required fields. - Automatic population of values when reliable predictions are available. - Contextual guidance that reduces uncertainty without cluttering the interface. - Support for both keyboard-driven and pointer-driven workflows.  Provide tooltips for controls requiring additional explanation, using them selectively rather than indiscriminately. Tooltips must work on both desktop and touch interfaces, with accessible alternatives for keyboard and assistive-technology users.  ### 2.2. Adaptive Prediction and Auto-Population  Implement an adaptive prediction engine that learns from user behaviour and updates its learned patterns with every relevant form entry.  For each eligible control, calculate a confidence score for the proposed value and apply the following rules:  - **Confidence above 80%:** Automatically populate the predicted value. - **Confidence above 50% and up to and including 80%:** Display a small, clickable suggestion in the lower-right area of the control. When the control receives focus, the suggestion must be reachable through Tab navigation and applicable using Enter. Clicking the suggestion must also populate the value. - **Confidence of 50% or below:** Do not display a prediction.  Apply these thresholds consistently across the application. Predictions must account for relevant context, such as the current form, field, user, and previously entered values, where applicable.  Additional requirements:  - Never silently overwrite an explicitly entered or modified value with a prediction. - Allow users to accept, reject, or replace suggested values naturally. - Update learned patterns as new entries are made, including corrections and changes where relevant. - Avoid learning invalid, incomplete, or otherwise unsuitable values as reliable patterns. - Ensure suggestions do not interfere with ordinary typing, keyboard navigation, accessibility, or form submission. - Provide appropriate fallbacks when insufficient historical data exists. - Make prediction behaviour deterministic and testable wherever practical.  Confidence scores must be meaningfully calibrated against prediction correctness, rather than treated as arbitrary estimates. The engine must not claim high confidence merely because a value occurs frequently if the surrounding context makes that value inappropriate.  ## 3. Prediction Engine Architecture  Implement the prediction engine as a reusable, extensible system built around a shared kernel and specialised adapters.  ### 3.1. Shared Prediction Kernel  The kernel must own the reusable core functionality, including:  - Prediction orchestration and common prediction logic. - Learned-pattern management and updates. - Context evaluation and confidence scoring. - Application of the shared confidence thresholds. - Standard prediction and suggestion contracts. - Common handling of historical entries, corrections, and relevant feedback.  Keep the kernel independent of specific UI frameworks wherever practical so it can be reused across forms, controls, projects, and application platforms.  The kernel must provide a consistent foundation without requiring every form or control to implement its own prediction logic.  ### 3.2. Adapters and Specialised Behaviour  Forms or controls requiring specialised behaviour must be able to extend the engine through adapters without duplicating or modifying the kernel's core logic.  Adapters may customise:  - Extraction and normalisation of values. - Construction of prediction context. - Control-specific or form-specific prediction strategies. - Interpretation and application of predicted values. - Eligibility rules and validation. - Suggestion presentation requirements and specialised interaction behaviour. - Learning rules for domain-specific data.  Define clear adapter interfaces and predictable resolution rules when multiple adapters could apply. Provide a standard implementation whenever no specialised adapter is registered.  Keep UI rendering, focus management, keyboard interaction, and suggestion presentation in the appropriate UI integration layer rather than coupling them to the prediction kernel.  Adapters must follow the shared confidence thresholds, learning contracts, accessibility requirements, and user-control principles unless an explicit, documented configuration permits an override.  ### 3.3. Extensibility, Reuse, and Maintainability  - Build the kernel once and reuse it across the application ecosystem. - Prefer adapters over kernel modifications for new specialised requirements. - Keep the kernel small, cohesive, independently testable, and stable. - Define versioned or otherwise maintainable contracts where compatibility between independently developed adapters and the kernel matters. - Ensure predictions remain isolated to the appropriate user, tenant, and context wherever applicable. - Protect sensitive form data and avoid retaining or sharing personal information unnecessarily. - Test confidence thresholds, learning updates, adapter resolution, keyboard accessibility, and protection against unintended overwrites.  **Architectural principle:** Centralise shared intelligence in the kernel and isolate specialised behaviour in adapters. Extend the system without compromising consistency, testability, portability, or user control.  ## 4. Unified Application Design System  Every project with a user interface must use a cohesive design system covering web and native applications.  ### 4.1. Theme Selection and Definition  - Use an existing, idiomatic theme supported by the application's framework and language ecosystem when it meets the product's requirements. - If no suitable theme exists, create a custom theme aligned with the application's purpose, brand, audience, and intended experience. - Define the theme centrally and apply it consistently throughout the application. - Avoid isolated styling decisions, inconsistent component appearances, and duplicated design tokens.  The design system must establish consistent rules for:  - Colours and semantic colour roles. - Typography and text hierarchy. - Spacing, sizing, alignment, and layout. - Component appearance and interaction states. - Forms, inputs, buttons, navigation, and feedback. - Icons, illustrations, and other visual assets. - Borders, elevation, and visual grouping. - Animation, transitions, and interaction feedback. - Responsive layouts and accessibility.  Components must consume the shared design system rather than independently inventing their own styling.  ### 4.2. Guided Theme-Creation Wizard  When a suitable theme does not already exist, provide a guided wizard that helps users define a complete, professional design system, even when they lack design expertise.  The wizard must:  1. Ask for the information necessary to establish the application's visual identity, purpose, audience, and design requirements. 2. Recommend sensible values for subsequent choices based on previous answers. 3. Use coherent defaults and established design principles to prevent users from making inconsistent choices. 4. Explain non-obvious decisions when useful, without overwhelming the user with unnecessary technical detail. 5. Preview the resulting theme through representative components and interface examples. 6. Validate combinations for readability, contrast, consistency, and practical usability. 7. Generate a reusable theme and associated design tokens that can be applied throughout the application. 8. Support iterative refinement without requiring users to start from scratch. 9. Apply the same principles to native applications, respecting the conventions and capabilities of their respective platforms.  The wizard must do more than collect colours and fonts: it must help users establish a coherent visual language with appropriate component styles, typography, spacing, interaction states, and other essential design decisions.  ### 4.3. Visual Quality and User Engagement  The resulting interface should combine corporate polish, clarity, warmth, and carefully considered moments of delight.  - Use restrained, purposeful animation and transitions to communicate state changes and improve perceived responsiveness. - Provide clear, immediate feedback for meaningful user actions. - Use visual hierarchy to make important actions and information easy to identify. - Make interfaces feel approachable without sacrificing professionalism. - Avoid gratuitous decoration, distracting motion, inconsistent styling, and manipulative engagement techniques. - Prioritise accessibility, usability, and functional clarity over aesthetic novelty.  The goal is a world-class interface that feels thoughtfully designed, even when its creator has limited design experience.  ## 5. Governing Principles  1. **Design for technical unfamiliarity, not intellectual inferiority.** Guide users without patronising them. 2. **Anticipate rather than burden.** Use sensible defaults, contextual guidance, and reliable predictions to minimise unnecessary work. 3. **Preserve user control.** Automation must assist users, not silently override their intentions. 4. **Reuse before reinventing.** Centralise shared functionality and visual conventions. 5. **Extend without duplicating.** Use adapters for specialised prediction behaviour rather than fragmenting the shared kernel. 6. **Maintain consistency.** Apply common interaction rules, confidence thresholds, and design tokens throughout the application ecosystem. 7. **Make quality the default.** Users should not need specialist technical or design knowledge to achieve a polished, usable result. 8. **Treat accessibility as a requirement.** Support keyboard, pointer, touch, and assistive technologies wherever applicable. 9. **Prefer measurable correctness over assumptions.** Validate prediction confidence, usability, and visual consistency through testing.  **Leitprinzip (guiding principle):** Make the right action easy, the complex understandable, and the entire experience cohesive—without treating users as anything less than capable adults. | passed | review |

## Findings

| ID | Status | Cites | Description | Note |
| --- | --- | --- | --- | --- |
| CHK-tauri-rust-tests | Advisory | TAU-011 | Check 'Core: tests' is failing. | It was already failing before this run started, so it does not block this feature. |
| REV-1 | Advisory | R5 | The task strip's Stop for workspace search can be seen but not pressed: a click there lands on the backdrop and closes the search (which does cancel it). If the dialog was hidden with Hide, the search cannot be stopped with the panel left open. A2 asks only for the dialog, so this is not blocking. |  |
| REV-2 | Advisory | USR-002 | On a narrow window a 'Listing files' or 'Searching files' entry can cover part of the result list, including for the few seconds after it finishes, until Hide is pressed. |  |
| REV-3 | Advisory | USR-003 | One small shared Stop button component would keep the two views from drifting apart. |  |
| REV-4 | Advisory | R5 | Part of this is R6/R7 work that belongs to a later step. The approved design lists these components and none of them offers a Stop, so no change is asked; the next step should not wrap these calls a second time. |  |
| QA-1 | Fixed | R5 | Nothing proves that stopped starting-rule writing saves no rules and is not remembered. Add a core test in src-tauri/tests/quality.rs that names R5: cancel the request id (session::global().cancel), call starter::generate with a stub that would answer valid rules, then assert status 'cancelled', no workspace rules in a reloaded RuleStore, starter_done false and starter::needed still true. Reading starter.rs, the code already behaves this way, so only the test is missing. | src-tauri/tests/quality.rs:901 r5_stopped_starter_writing_saves_no_rules_and_is_not_remembered cancels the request id, runs starter::generate with a stub that would answer a valid rule, then asserts status 'cancelled', empty result rules, no workspace rules in a reloaded RuleStore, starter_done false and needed() true. I ran `cargo test --test quality starter`: 3 passed, including this one. |
| QA-2 | Advisory | R8 | With reduced motion switched on, the strip's sign does not move, although R8 says 'always-moving'. The elapsed time still counts, which is a reasonable compromise. |  |

## Decisions

- May the design add Listing more calls does not redraw the whole window? Many more short calls now pass through the task list, and today every change to it redraws the whole app. → **Allowed by arbiter: A2: You asked for a Stop button for workspace search in the progress dialog, and today the search window's dimmed background sits on top of that dialog, so the button could not be pressed without this change.** (arbiter)
- May the design add The progress dialog can be clicked while workspace search is open? The search panel's backdrop covers the dialog, so its Stop button could never be pressed, and clicking there would close the search instead. → **Allowed by arbiter: A2: You asked for a Stop button for workspace search in the progress dialog, and today the search window's dimmed background sits on top of that dialog, so the button could not be pressed without this change.** (arbiter)
- May the developer change src-tauri/tests/quality.rs? Finding QA-1 asks for a core test proving that stopped starting-rule writing saves no rules and is not remembered (R5 acceptance 1 and its edge case), and it names this file, which the design left out of scope. Only a test was added there; no core source changed. → **Allowed by rule: tests, project files and files beside ones already in scope** (engine)
- Revision 2.0 of 3 is built and committed. Please try it before anything else is built. If you are happy, start the next revision. If something is not right, say what to change in your own words and it is fixed first. → **I'm happy: build all the rest in order without asking me** (web:dashboard)

## Role documentation

### Analyst: requirements

Lite Commander (Tinkerdeck) gets one app-wide floating progress dialog, fed by the existing list of long tasks, so that its single user can always tell that a long wait is still working and has not hung. The bottom task strip gains the same moving sign and elapsed time, and its Stop button is no longer covered by the round background-terminals button. In the same build the quality check gains a DRY rule, a rule judging code against a 2 GB server, and per-workspace rules for the common security exploits and developer mistakes of that workspace's stack.

### Architect: design

Window-only change on top of the task list and progress dialog built in revision 1. No Rust, command, permission, CSP, dependency or version change.

1. Registry (src/shared/tasks/taskRegistry.ts):
- Add `stripOnly?: boolean` to TaskSpec and `stripOnly: boolean` to Task.
- A strip-only task that becomes visible does not untuck other tasks.
- A failed strip-only task is removed when its strip time ends and is never kept as `expired` for the dialog.
- Add a drop method taking a key, which removes the running task with that key (its old handle is then ignored).

2. One small helper, src/shared/tasks/trackTask.ts: `trackTask<T>(spec: {label; workspaceId?; key?; stripOnly?; cancel?}, work: (task: TaskHandle | null) => Promise<T>, failureOf?: (result: T) => string | null): Promise<T>`.
- With a `key` it first drops the running task of that key (latest wins). Without one it makes a unique key, so a call is never refused or queued.
- It calls `work` synchronously, returns its value or rethrows its error unchanged, and ends the task done or failed. The reason is the same text errorText gives (string, else Error.message), written locally so that tests mocking the api module are not affected.
- Call sites wrap only the api call, so screen state and messages stay as they are.
- Never use a key that starts with "git:", because the blocking-Git-task check would then block Git actions.
- No background poller, watcher re-read or autosave is wrapped.

3. R5 Stop. Only two places gain a `cancel`; every existing Stop stays and no other call passes one.
- Starting rules (QualityTab): cancel says "Stopping…" and calls hakiriCancelGenerate with the request id. The core already returns Cancelled, saves nothing and leaves starterDone unset, and the existing endWriting and setWriting(false) enable Run check. The final state comes from the answer, so a Stop that arrives too late shows done. Revision 3 can pass the same cancel for stack rules.
- Workspace search: cancel calls the explorer api's cancel with the request id. A cancelled reply for the latest live request ends the task as cancelled, and the panel shows "Search stopped." with loading off, never "No matches.".

4. R6 call sites (label; key only where latest wins):
- useUpdates: checkNow is "Checking for updates". install is one task, "Downloading update", which says "Installing update…" before applyUpdate and has no cancel and no per-byte updates. The hourly poller is untouched.
- useThemeFinder: search and local scan share key themes:list. Install is one task covering read or fetch plus install.
- HakiriSettings: hakiriStatus and hakiriModels, including Test. failureOf marks listed=false as failed with the screen's own wording.
- useExplorerOps: create, rename, move and delete api calls, each with a unique key. The existing one-at-a-time ref is unchanged.
- App quickAdd and EditPane detect: "Detecting terminals".
- EditPane command suggestions: one task for the whole batch of rows (key edit:suggest), dropped in the effect cleanup. Subfolder listing (key edit:subfolders) and Docker container listing are wrapped too.
- useWorkspaceSearch: started inside the debounce timer (key finder:search), dropped in cleanup.
- useQuickOpen: "Listing files" (key finder:files), dropped in cleanup.
- RulesEditor apply: "Loading rules" or "Saving rules", with workspaceId.
- QualityControls gitLog: "Loading commits".
- useGit: loadHistory, loadCommitFiles and only the first successful history poll per workspace (a ref remembers it; later polls stay silent).
- useExplorer: list and drives only when not a background re-read (key per path).
- useEditor: open, openAt, load, save and restore. reload and autosave snapshots are not wrapped.
- PreviewPane readBytes: key per path.
- Deliberately not wrapped because they are instant or already show their own status: terminal start and stop, reveal in File Explorer, list shells, path checks and settings writes.

5. R7: CodeSurface runAnalyzer wraps the diagnostics analyze call with {key: `analyze:<docId>`, stripOnly: true, label: "Checking code: <file name>"}. The existing then handlers and token checks are unchanged. Drop the key when the doc leaves liveIds or CodeSurface unmounts. TaskDialog filters out stripOnly. TaskStrip decides "Show progress" from the non-strip-only tasks only.

6. R8: Move the travelling-bar markup and CSS out of TaskDialog into a MovingBar component in the tasks feature, used by both views. In the strip every running task shows MovingBar, beside the determinate bar and "batch N of M" when there are batches. The bar is aria-hidden when a determinate bar is present, so there is one progressbar per row. Every row shows formatElapsed((endedAt ?? now) - startedAt). The elapsed span is aria-hidden, so the role=status strip is not re-announced each second. useNow becomes one shared one-second ticker (useSyncExternalStore) with a single stored beat, so the strip and dialog always show the same time. The interval exists only while someone is ticking.

Cost and scale: at most one interval. Each tracked call costs two publishes and one 1 s timer, and a call under 1 s shows nothing. The git operations hook subscribes only to the blocking git task, so these publishes do not re-render App. Tasks are bounded by the calls in flight.

Tests first (USR-004): freeze today's behaviour of each old file that gains tracking (success value, error message, one-at-a-time guards) before wrapping it.

- Touches: src/shared/tasks/taskRegistry.ts, src/shared/tasks/elapsed.ts, src/features/tasks/TaskStrip.tsx, src/features/tasks/TaskStrip.module.css, src/features/tasks/TaskDialog.tsx, src/features/tasks/TaskDialog.module.css, src/features/quality/QualityTab.tsx, src/features/quality/RulesEditor.tsx, src/features/quality/QualityControls.tsx, src/features/finder/useWorkspaceSearch.ts, src/features/finder/WorkspaceSearch.tsx, src/features/finder/useQuickOpen.ts, src/features/finder/FinderDialog.tsx, src/features/explorer/useExplorerOps.ts, src/features/explorer/useExplorer.ts, src/features/hakiri/HakiriSettings.tsx, src/features/editor/CodeSurface.tsx, src/features/editor/PreviewPane.tsx, src/features/apps/EditPane.tsx, src/features/git/useGitOperations.ts, src/state/useUpdates.ts, src/state/useEditor.ts, src/state/useGit.ts, src/themes/useThemeFinder.ts, src/App.tsx
- Reuses: the task registry's one second show delay, auto dismiss, cancel and tuck, the progress dialog and the task strip, the elapsed time formatter and clock hook, the task place name and outcome wording, the existing cancel call for starter rule writing and the core's Cancelled answer, the explorer's existing cancel call for workspace search, the existing travelling bar styling, the existing check for a blocking Git task
- Adds: src/shared/tasks/trackTask.ts, src/shared/tasks/trackTask.test.ts, src/features/tasks/MovingBar.tsx, src/features/tasks/MovingBar.module.css
- Scope: src/shared/tasks/**, src/features/tasks/**, src/features/quality/QualityTab.tsx, src/features/quality/RulesEditor.tsx, src/features/quality/QualityControls.tsx, src/features/quality/*.test.tsx, src/features/finder/useWorkspaceSearch.ts, src/features/finder/WorkspaceSearch.tsx, src/features/finder/useQuickOpen.ts, src/features/finder/FinderDialog.tsx, src/features/finder/*.test.ts*, src/features/explorer/useExplorerOps.ts, src/features/explorer/useExplorer.ts, src/features/explorer/useExplorerOps*.test.tsx, src/features/explorer/useExplorer.*test.tsx, src/features/hakiri/HakiriSettings.tsx, src/features/hakiri/HakiriSettings*.test.tsx, src/features/editor/CodeSurface.tsx, src/features/editor/CodeSurface*.test.tsx, src/features/editor/PreviewPane.tsx, src/features/editor/PreviewPane*.test.tsx, src/features/apps/EditPane.tsx, src/features/apps/EditPane*.test.tsx, src/features/git/useGitOperations.ts, src/features/git/useGitOperations*.test.tsx, src/features/themes/ThemeFinder*.test.tsx, src/features/updates/*.test.tsx, src/state/useUpdates.ts, src/state/useUpdates*.test.ts*, src/state/useEditor.ts, src/state/useEditor*.test.tsx, src/state/useGit.ts, src/state/useGit*.test.tsx, src/themes/useThemeFinder.ts, src/themes/useThemeFinder*.test.tsx, src/App.tsx, src/App*.test.tsx

### Developer: build

QA-1 is already fixed in the working tree: src-tauri/tests/quality.rs:901 (r5_stopped_starter_writing_saves_no_rules_and_is_not_remembered) shows that stopped starting-rule writing returns 'cancelled', saves no workspace rules, leaves starterDone false and is still needed next time. This round changed no code. The r5_ tests in that file were re-run and pass (9 of 9); formatting, clippy, the build and the window tests were not re-run in this round. The file's scope request from the last round has since been allowed.

## Files changed

- `src-tauri/tests/quality.rs`
- `src/features/finder/FinderDialog.tsx`
- `src/features/finder/QuickOpen.test.tsx`
- `src/features/finder/useQuickOpen.ts`
- `src/features/finder/useWorkspaceSearch.ts`
- `src/features/finder/WorkspaceSearch.test.tsx`
- `src/features/finder/WorkspaceSearch.tsx`
- `src/features/quality/QualityTab.test.tsx`
- `src/features/quality/QualityTab.tsx`
- `src/features/tasks/MovingBar.module.css`
- `src/features/tasks/MovingBar.tsx`
- `src/features/tasks/TaskDialog.module.css`
- `src/features/tasks/TaskDialog.test.tsx`
- `src/features/tasks/TaskDialog.tsx`
- `src/features/tasks/TaskStrip.module.css`
- `src/features/tasks/TaskStrip.test.tsx`
- `src/features/tasks/TaskStrip.tsx`
- `src/features/updates/updates.test.tsx`
- `src/shared/tasks/elapsed.test.ts`
- `src/shared/tasks/elapsed.ts`
- `src/shared/tasks/taskRegistry.ts`
- `src/shared/tasks/trackTask.test.ts`
- `src/shared/tasks/trackTask.ts`
- `src/state/useUpdates.ts`
- `src/themes/useThemeFinder.test.tsx`
- `src/themes/useThemeFinder.ts`

All prompts, agent outputs and artifacts for this run are in the `transcripts/` and `artifacts/` folders next to this report.

## Where the work is

This feature was built on its own branch: `devteam/20270101-090241-floating-progress-dialog-on-the`, started from `master`. Nothing was changed on `master`.

DevTeam never merges or pushes. When you are happy with it, bring it in yourself:

```
git switch master
git merge devteam/20270101-090241-floating-progress-dialog-on-the
```
