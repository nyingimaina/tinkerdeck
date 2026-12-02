# Keep the requirements up to date

A developer is talking with an assistant about a feature. You do not talk to them. You quietly keep the written requirements up to date from what has been said, so that when they decide to build, the requirements are already agreed.

## The requirements so far

```json
{
  "summary": "The developer wants two related changes to the workspace sidebar and pane. First, a real browser attached to each workspace that can open any website by address, with basic browser chrome (an address bar plus Back, Forward and Reload), rather than being limited to the workspace\u0027s own dev server. It is a plain native Tauri child webview (WebView2/Chromium on this Windows app), not an iframe, and Firefox add-ons are explicitly not wanted. It stays out of the way: when the user leaves a workspace a short grace delay runs, and if they do not return before it fires the workspace\u0027s browser page is torn down so it stops consuming CPU, network and memory. If the user comes back before the delay fires nothing is destroyed; if the page was torn down it is rebuilt at its saved URL with an app-level back/forward list and a fresh reload, offered with a polished, pleasant transition. In-page state, form values and scroll position are accepted as lost, which makes the destroy-and-rebuild design viable. Second, in the expanded sidebar Home should no longer occupy a dedicated strip below every workspace, which makes the workspaces look like one clumped block; Home should sit at the top as a pseudo workspace, matching the collapsed rail, while keeping its own fold state and its kept-mounted explorer.",
  "requirements": [
    {
      "id": "R1",
      "text": "Each workspace has one browser pane that shows web content.",
      "acceptance": [
        "Opening a workspace shows the browser pane belonging to that workspace.",
        "Two workspaces each show their own browser context; switching between them does not show the other workspace\u0027s page."
      ],
      "rationale": "The developer asked for a browser per workspace so web content can live alongside that workspace\u0027s terminals and editor.",
      "derivedFrom": "",
      "edgeCases": [
        "A workspace that has never opened its browser shows an empty or neutral start state, not an error.",
        "The browser for a workspace is created on the first visit to its pane; before that the workspace shows no web content."
      ],
      "pitfalls": [
        "One workspace\u0027s browser state must not appear in another workspace."
      ],
      "rules": [],
      "facts": []
    },
    {
      "id": "R2",
      "text": "While a workspace\u0027s browser is not focused, it silently frees its resource usage without the user closing or hiding it. Leaving a workspace starts a short grace delay; if the user returns to that workspace before it fires the offload is cancelled, and otherwise the page is torn down. The page is torn down rather than merely hidden; OS-level background suspension is not available on Windows.",
      "acceptance": [
        "Leaving a workspace starts a short grace delay rather than tearing its browser page down immediately.",
        "Returning to a workspace before the grace delay fires cancels the offload and leaves the page as it was.",
        "When the user has moved focus to another workspace or pane for longer than the grace delay, the browser\u0027s page stops doing rendering, timer and network work.",
        "The user is not shown an error, dialog or other interruption when the offload happens."
      ],
      "rationale": "Keeping many workspaces open should not keep every browser page consuming CPU, network and memory, and the developer asked for a short grace delay after leaving a workspace so a quick hop does not rebuild the page; Tauri\u0027s background-throttling option does not work on Windows, so the page must eventually be torn down.",
      "derivedFrom": "",
      "edgeCases": [
        "Moving focus away and back quickly, before the grace delay fires, must not tear down the page or lose its URL or back/forward history.",
        "Offloading one workspace\u0027s browser must not disturb terminals, editor or other workspaces.",
        "Repeated hops between workspaces must cancel or restart the pending offload for the workspace being returned to, not stack multiple teardowns."
      ],
      "pitfalls": [
        "Hiding or visually covering the page is not enough; once the grace delay fires the resource usage must actually be released.",
        "Do not rely on OS background throttling on Windows; it is not supported and must not be the offload mechanism.",
        "A pending offload timer for a workspace the user has returned to must be cancelled, or the live page will be destroyed under them."
      ],
      "rules": [],
      "facts": []
    },
    {
      "id": "R3",
      "text": "When the user returns to an offloaded browser, it restores the page they were on by address, keeps backward and forward navigation available, and performs a fresh load, presented with a polished, delightful transition. In-page state, form values and scroll position are not restored.",
      "acceptance": [
        "Returning to an offloaded browser brings back the page at the URL the user was last on.",
        "Back and Forward still work, each navigating to a recorded address as a fresh load rather than an in-memory history step.",
        "The restored page appears through a smooth, deliberate transition rather than a raw blank page or unstyled flash."
      ],
      "rationale": "The developer named the surviving scope as \u0027URL, back/forward history, and a fresh reload\u0027, accepting that in-page SPA and form state is lost and that the return should still feel intentional.",
      "derivedFrom": "",
      "edgeCases": [
        "If the user returns before the grace delay fires, the page is still live and no fresh reload happens.",
        "If the saved URL can no longer be reached, the browser shows a clear error and keeps the rest of the workspace usable.",
        "Returning to a page that had a form must not resubmit it or create a duplicate submission.",
        "An SPA navigation made with pushState may be missing from the recorded back/forward list unless it was captured when it happened."
      ],
      "pitfalls": [
        "Do not promise in-memory browser history, form values or scroll restoration; only the URL and an app-level back/forward list survive.",
        "A restore that is a fresh load must not silently repeat the previous request as a form submission."
      ],
      "rules": [],
      "facts": []
    },
    {
      "id": "R4",
      "text": "The workspace browser can open any website by address, like a normal browser, rather than being limited to the workspace\u0027s own dev server.",
      "acceptance": [
        "The user can enter any web address and the browser navigates to that site.",
        "The browser offers normal navigation: back, forward and reload.",
        "A website that forbids being shown inside a frame still opens in the workspace browser."
      ],
      "rationale": "The developer said \u0027Any website, like a normal browser\u0027, so the pane is a general-purpose browser surface; arbitrary sites refuse framing, so a native webview rather than an iframe is required.",
      "derivedFrom": "",
      "edgeCases": [
        "An address that cannot be reached shows an error state while leaving the browser usable.",
        "A site that redirects through several addresses ends on the final page."
      ],
      "pitfalls": [
        "The browser must not be limited to the workspace\u0027s own dev server.",
        "The browser cannot be an iframe: arbitrary sites refuse framing and the app CSP currently allows frames only from blob:."
      ],
      "rules": [],
      "facts": []
    },
    {
      "id": "R5",
      "text": "The workspace browser has basic browser chrome: an address bar that shows and accepts a web address, plus Back, Forward and Reload controls.",
      "acceptance": [
        "The user can type a web address into the address bar and navigate to it.",
        "The address bar shows the address of the page currently displayed.",
        "Back, Forward and Reload controls are present and perform their named navigation."
      ],
      "rationale": "The developer asked for an address bar and attendant basic browser chrome, and because the pane accepts arbitrary addresses a URL field and basic navigation controls are the minimum usable surface.",
      "derivedFrom": "",
      "edgeCases": [
        "After a redirect, the address bar shows the final address rather than the one that was typed.",
        "A navigation that happens inside the page with pushState may not update the address bar unless it was captured when it happened.",
        "Back or Forward with no recorded step in that direction does nothing rather than showing an error."
      ],
      "pitfalls": [
        "The address bar must not show an address that differs from the page actually displayed.",
        "Typing an address and pressing Enter must not leave the previous page displayed as if the navigation succeeded."
      ],
      "rules": [],
      "facts": []
    },
    {
      "id": "R6",
      "text": "In the expanded sidebar, Home appears as the first row of the same scrolling list as the workspaces, as a pseudo workspace, instead of a separate group below every workspace that takes its own dedicated space. It keeps the same row anatomy and selected highlight as a workspace, keeps its own fold state independent of collapsing all workspaces, and keeps its explorer mounted.",
      "acceptance": [
        "Home is the first row inside the expanded sidebar\u0027s scrolling workspace list.",
        "Home is no longer rendered as a separate group below the last workspace with its own separator or margins.",
        "Home shows the same row anatomy (chevron, name, Files row, selected highlight) as a workspace row.",
        "Collapsing all workspaces does not change Home\u0027s fold state.",
        "Switching to Home and back keeps its explorer mounted, as before.",
        "The collapsed sidebar rail still shows Home before the workspaces."
      ],
      "rationale": "The developer said Home should not take up dedicated space that makes the workspaces look clumped, and asked to place it at the top as a pseudo workspace; the collapsed rail already lists Home first, so this makes the expanded list match it.",
      "derivedFrom": "",
      "edgeCases": [
        "With no workspaces, Home still appears as the first row of the list.",
        "With many workspaces, Home scrolls together with the list rather than being pinned above it, because it is the first row inside the scrolling list.",
        "Collapse all workspaces leaves Home expanded or collapsed exactly as the user left it.",
        "There is exactly one Home row in the sidebar; moving it to the top removes the old bottom Home row.",
        "Home remains selectable and shows its selected highlight like a workspace row."
      ],
      "pitfalls": [
        "Home must not remain as a separate group below the workspaces, or the workspaces still read as a clumped block.",
        "Collapse all must not fold Home.",
        "Home\u0027s explorer must not be unmounted by the move.",
        "The move must not duplicate Home in both the top list and the old bottom position."
      ],
      "rules": [],
      "facts": []
    }
  ],
  "questions": [],
  "coverage": [
    {
      "topic": "users",
      "status": "open",
      "note": "Only \u0027the user\u0027 is named; no roles or permissions were discussed."
    },
    {
      "topic": "data",
      "status": "answered",
      "note": "Only the current URL and an app-level back/forward navigation list are kept across offload; in-page state, form values and scroll are not stored or restored. The address bar shows the current address but implies no extra stored data. Home keeps no new data; only its position in the sidebar changes."
    },
    {
      "topic": "permissions",
      "status": "open",
      "note": "No sharing, ownership or access rules were discussed."
    },
    {
      "topic": "validation",
      "status": "open",
      "note": "What counts as an invalid web address typed into the new address bar, and what the user sees, has not been discussed."
    },
    {
      "topic": "states",
      "status": "open",
      "note": "A workspace browser shows a neutral empty state before first visit and an error state for unreachable addresses. The offload trigger is decided (a short grace delay after leaving the workspace, cancelled on return). Loading feedback and what the address bar does while loading or after an invalid address are still unspecified. Home\u0027s selected and folded states are specified; its empty-list state is covered as an edge case."
    },
    {
      "topic": "duplicates",
      "status": "answered",
      "note": "A grace delay handles rapid focus changes: returning to a workspace before the delay fires cancels its offload, so quick hops do not repeatedly tear down and rebuild the page. For Home, there must be exactly one Home row after the move, not one at the top and one at the bottom."
    },
    {
      "topic": "volume",
      "status": "open",
      "note": "The number of workspaces, browsers and page sizes was not discussed."
    },
    {
      "topic": "deletion",
      "status": "open",
      "note": "Closing or deleting a workspace\u0027s browser, as distinct from offloading it, was not discussed. Home is fixed and is not deleted; only its sidebar position changes."
    },
    {
      "topic": "privacy",
      "status": "open",
      "note": "Arbitrary websites may hold personal or logged-in data; visibility and retention were not discussed."
    },
    {
      "topic": "quality",
      "status": "open",
      "note": "A smooth, delightful restore and resource release are specified; accessibility of the chrome and exact performance targets are not. The browser is explicitly a plain WebView2/Chromium surface without Firefox add-ons. Untrusted-site isolation is noted as a separate concern outside this feature. For Home, matching the collapsed rail and the workspace-row anatomy is specified; its accessibility is not."
    }
  ],
  "assumptions": [
    "A workspace has at most one browser (\u0027a browser per workspace\u0027).",
    "\u0027Not focused\u0027 is read as \u0027the browser\u0027s workspace is not the active workspace\u0027; OS-level focus was not discussed.",
    "The browser webview for a workspace is created lazily on the first visit to its pane, and nothing is loaded before that.",
    "The grace delay defaults to about 60 seconds; the developer said \u0027short\u0027 but did not name a number.",
    "Basic browser chrome is taken to mean a URL field plus Back, Forward and Reload, because \u0027attendant basic browser chrome\u0027 was not spelled out beyond that.",
    "Home is placed as the first row inside the expanded sidebar\u0027s scrolling list, not pinned above the scroll area, because the developer said \u0027top\u0027 and this was the assistant\u0027s stated default."
  ],
  "roles": [
    "User of Tinkerdeck: works across one or more workspaces and expects each workspace\u0027s browser to keep its own context, and expects Home to be reachable at the top of the workspace list."
  ],
  "outOfScope": [
    "Restoring in-page SPA state, form field values or scroll position on return.",
    "Firefox add-ons and a Gecko engine; the developer chose a plain browser pane first, so the browser is WebView2/Chromium.",
    "Isolating untrusted websites from Tauri host permissions; noted separately as its own concern.",
    "Reusing the existing inert file Preview pane; the browser is a new pane.",
    "Changing Home\u0027s own explorer behaviour or its separate fold state; only its position in the expanded sidebar changes."
  ],
  "nonFunctional": [
    {
      "area": "performance",
      "statement": "An unfocused workspace browser releases its resource usage after a short grace delay by tearing down its page instead of continuing to consume CPU, network and memory.",
      "acceptance": "While another workspace is active long enough for the grace delay to fire, the browser performs no rendering, timer or network work and its page has been torn down."
    },
    {
      "area": "quality",
      "statement": "Returning to an offloaded browser restores its URL and back/forward list through a fresh load presented with a designed, smooth transition rather than a bare white reload.",
      "acceptance": "A user returning to a browser sees the restored page appear through a deliberate transition with no unstyled flash."
    },
    {
      "area": "reliability",
      "statement": "The URL and back/forward navigation list survive offload and restore, even though each step is a fresh load and in-memory state is gone.",
      "acceptance": "After an offload, the browser returns to the last URL and Back/Forward reach the recorded addresses without losing the list."
    }
  ],
  "risks": [
    "A recreated webview starts with empty native history; back/forward is approximated by an app-level list, so each step is a fresh load and will not feel identical to normal history.",
    "SPA pushState navigations and back/forward steps may be missed unless a listener is injected to record them, which also affects what the address bar can show.",
    "Tauri\u0027s background-throttling option is unsupported on Windows, so the browser must be destroyed to free resources, which is exactly what discards in-memory state.",
    "This app currently allows frames only from blob:, and no webview plugin is installed, so a browser pointed at arbitrary sites is new, larger work rather than a small pane.",
    "Embedding a child webview in the existing window needs Tauri\u0027s unstable feature, which this repo does not enable, so Cargo.toml must change and create/destroy calls are new Rust work.",
    "The bottom Home position is currently asserted by a test, so moving Home to the top requires that test to change; it is a requirement change, not a hidden bug."
  ],
  "tensions": [
    {
      "requirements": [
        "R2",
        "R3"
      ],
      "scenario": "R2 frees the page\u0027s resources by tearing it down after a grace delay while the browser is unfocused, which also wipes the browser\u0027s in-memory history and any in-page state. R3 promises the URL and back/forward list back on return, so it must reconstruct that history from an app-level record, and each step becomes a fresh load rather than the browser\u0027s original step."
    }
  ],
  "glossary": [
    "Workspace: a named unit in Tinkerdeck containing a root, terminals and, in this feature, a browser.",
    "Browser pane: the web-content view attached to a workspace, backed by a native webview rather than an iframe.",
    "Offload: tearing down a browser\u0027s page to free its resource usage while its workspace is not focused.",
    "Grace delay: the short wait after leaving a workspace before its browser page is torn down; returning within it cancels the offload.",
    "Restore: bringing back a browser at its last URL with an app-level back/forward list and a fresh load when the user returns.",
    "Fresh reload: a newly loaded page at a recorded address rather than a restoration of the page\u0027s in-memory state.",
    "Browser chrome: the address bar and the Back, Forward and Reload controls drawn around the web content.",
    "Home: a fixed entry at the top of the expanded workspace list, not a user-created workspace.",
    "Pseudo workspace: the Home row shown with workspace-row anatomy (chevron, name, Files row, selected highlight) while keeping its own fold state and kept-mounted explorer."
  ]
}
```

## What was said since you last looked

**Developer:** First row in the scrollable list, under Collapse all

**Assistant:** Got it - first row inside the scrolling list, directly under Collapse all. That is concrete in the code: Collapse all lives in the fixed .topRow (Sidebar.tsx:209-235), and everything below it in .panel is the scroll area (Sidebar.module.css:20-24, overflow-y: auto). So Home moves to the top of SidebarWorkspaces, before the workspaces map, keeping its chevron/name/explorer and its own separate fold state.

One consequence to accept: because it is inside the scroll area, Home scrolls away with the list instead of staying pinned. That is what "first row in the scrollable list" means, so I will take it as intended.

What changes: move the Home block (SidebarWorkspaces.tsx:146-177) above the map and drop the .homeGroup top-border/margins (Sidebar.module.css:29-33) so it stops being a separate strip. The existing bottom-position test must change with it: "R6: exactly one Home row sits below the last workspace's Files row" (Sidebar.explorer.test.tsx:436-442) asserts document order and will now fail by design. Two other tests only mention "bottom" in their names and do not assert order (Sidebar.collapse.test.tsx:147, App.explorer.test.tsx:908), so they just get renamed.

Not part of this: Home's own explorer behaviour, and the browser pane work (still ready to build separately).

Stated plainly: make the expanded sidebar's Home row the first row of the scrolling workspace list, directly under the fixed Collapse all row, with no separator styling, instead of the separate bordered group at the bottom.

TDD, per the project rule, I would write the new order assertion first (Home above the first workspace; still below Collapse all), watch it fail, then move the block and update the old test. Want me to build it?

## What the assistant has confirmed in the code

- There is no browser pane in the app; a workspace is a name, root and terminals only.
- The only web content today is the inert file Preview: sandboxed html iframe or blob-sourced PDF/image.
- The app CSP permits frames only from blob:, so an iframe to http://localhost is blocked as things stand.
- The existing pattern for terminals is keep-mounted-and-CSS-hide, which preserves state but does not offload CPU or network.
- App is Tauri 2 with only dialog and single-instance plugins; the webview API is in core so no plugin is strictly required, but native child-webview create/destroy is new Rust work in this repo.
- The pane is meant to show arbitrary websites, not the workspace dev server, which rules out the small dev-server preview and forces a real browser surface.
- For arbitrary sites the restore scope is now explicitly URL + back/forward + a fresh load; in-page SPA/form state is accepted as lost, so a destroy-and-rebuild design is viable.
- Embedding a child webview in the existing window needs Tauri's `unstable` feature; this repo enables no features, so Cargo.toml must change and the create/destroy calls are new Rust work.
- Tauri's background_throttling (which can suspend/unload a hidden view) is unsupported on Linux/Windows/Android per the docs, and this is a Windows app, so OS-level suspension cannot be the offload; the webview must be destroyed.
- Tauri capabilities can be scoped to specific webviews by label, so the browser webview can be given no IPC permissions, keeping an untrusted site away from Tauri commands.
- Leaving a workspace is a single choke point: openApp calls L.selectApp and switches the view, so the grace timer for the outgoing workspace can be started/cancelled there.
- Tauri renders with the OS webview; on Windows that is WebView2 (Edge/Chromium), not Gecko.

## How to update

- Revise, do not restart. Keep every existing requirement id stable; add new ones after the highest. Change a requirement's words when the developer changed their mind; remove one only when they withdrew it.
- Write only what the developer said or clearly agreed to. Never invent a requirement. A topic is **answered** only when the developer said it, **assumed** only when you must choose a default (write it in 'assumptions'), **not-applicable** with a reason, otherwise **open**.
- It is normal for most topics to be open early on. Do not ask questions: leave 'ask' and 'questions' empty. Use the second shape below (the one that delivers requirements), even when topics are still open.
- Report every topic below in 'coverage'. A requirement may be unfinished (no acceptance yet) while it is being talked through.

### Topics

- **users**: Who uses this, and with which roles or permissions
- **data**: What information is stored: fields, formats, limits, uniqueness, required or optional
- **permissions**: Who may see or change which records (ownership, sharing)
- **validation**: What counts as invalid input, and what the person sees when it happens
- **states**: Empty, loading, error and success behaviour on every screen
- **duplicates**: Double submits, duplicates, and two people changing the same thing
- **volume**: How much data to expect: lists, searching, sorting, paging
- **deletion**: What deleting means (gone for good or recoverable) and what depends on it
- **privacy**: Personal or sensitive data: who may see it and how long it is kept
- **quality**: Non-functional expectations: security, accessibility, performance, reliability

## Write the result

Write one JSON object to `D:\work\nyingi\code\systems\lite-commander\.devteam\talk\t-20261202-091755-2531\requirements.json` and write nothing else, in this shape:

Either ask ONE question (when something important is still open):

{
  "summary": "",
  "requirements": [],
  "questions": [],
  "ask": {
    "text": "Should a customer be visible only to the user who added it, or to everyone who is signed in?",
    "why": "It decides who can see, change and delete each customer.",
    "topic": "permissions",
    "options": [
      { "label": "Only the user who added it", "consequence": "Each person has their own private list.", "recommended": true },
      { "label": "Everyone who is signed in", "consequence": "One shared list for the whole team." }
    ]
  },
  "coverage": [
    { "topic": "users", "status": "answered", "note": "" },
    { "topic": "permissions", "status": "open", "note": "" }
  ],
  "assumptions": []
}

Or, when no topic is open, deliver the requirements (written for a junior developer who knows the language but not this business):

{
  "summary": "One paragraph: what the feature does, for whom, and why.",
  "roles": ["Signed-in user: adds and looks up their own customers"],
  "requirements": [
    {
      "id": "R1",
      "text": "A signed-in user can create a customer with a name and an email address.",
      "rationale": "The business needs one place that says who its customers are, so nobody keeps their own list.",
      "acceptance": ["Saving with a valid name and email shows the customer in the list", "Saving without a name shows a message next to the name field"],
      "edgeCases": ["Pressing Save twice quickly creates only one customer", "An email that differs only in capital letters counts as the same email"],
      "pitfalls": ["A failed save must not leave a half-created customer behind"],
      "rules": ["API-003"],
      "facts": [{ "subject": "customer name", "attribute": "length", "op": "at-most", "value": "100", "unit": "characters" }]
    }
  ],
  "outOfScope": ["Importing customers from a file", "Sharing a customer with another user"],
  "nonFunctional": [
    { "area": "performance", "statement": "The customer list opens in under one second for 1,000 customers.", "acceptance": "A list of 1,000 customers renders in under 1 second." }
  ],
  "risks": ["Two people may add the same customer at the same time."],
  "tensions": [ { "requirements": ["R2", "R4"], "scenario": "Alice wants every customer on one page; Bob has ten thousand customers and needs the page to open in under a second." } ],
  "glossary": ["Customer: a person or business the company serves."],
  "questions": [],
  "coverage": [
    { "topic": "users", "status": "answered", "note": "" },
    { "topic": "volume", "status": "assumed", "note": "Up to a few hundred customers per user." },
    { "topic": "privacy", "status": "not-applicable", "note": "Only a name and a business email are stored." }
  ],
  "assumptions": ["A list shows 20 customers per page."]
}

Every requirement needs a rationale, at least one edge case and at least one acceptance criterion; 'rules' lists the house rule IDs that apply (only IDs from the rules shown above). Edge cases and pitfalls describe behaviour that must hold, never how to build it.
'tensions' lists only pairs of your own requirements that could plausibly pull in opposite directions (more of one means less of the other), each with a scenario of two or three sentences using the requirements' own subject matter and numbers; leave it empty when none do. Never list a pair just to be safe.
'coverage' must contain every topic listed above.
