# Keep the requirements up to date

A developer is talking with an assistant about a feature. You do not talk to them. You quietly keep the written requirements up to date from what has been said, so that when they decide to build, the requirements are already agreed.

## The requirements so far

```json
{
  "summary": "Workspace tabs gain coordinated behaviours. Terminal tabs can now be closed, which hides the tab without stopping a running shell, prompting, or changing the saved workspace; the sidebar tree keeps every terminal and its true live state (green running, orange starting/stopping, grey stopped, and its existing red for failed), and choosing that terminal in the tree reopens its tab. The \u003E_ Console tab\u0027s x hides the console group for the session while leaving consoles mounted and running, including in a workspace with no consoles, which reveals the existing \u0027This workspace has no terminals.\u0027 empty state. When no tabs are open, the strip shows a \u0027No tabs open\u0027 note with a Reopen Console button that brings the \u003E_ Console tab back. The strip x is restyled as a drawn icon button on a soft warm pill that warms and turns red with one short pop on hover, respecting reduced motion. Every tab in the workspace strip also gets a right-click context menu built from one shared item set (Copy tab name, Close, Close others, Close all, Close to the left, Close to the right, with labels overridable) plus items specific to each tab kind (terminal Start/Stop/Restart; Console New console; editor Save, Save as, Raw/Preview, Copy path, Copy relative path, Reveal in File Explorer), acting on the tab that was right-clicked.",
  "requirements": [
    {
      "id": "R1",
      "text": "A workspace\u0027s \u003E_ Console tab carries a close control (x), like the editor tabs in the same strip. Choosing it hides the console group from the strip for the session without closing, stopping or prompting; every console keeps running and keeps its scrollback, and the tab can be brought back with Reopen Console (R7). In a workspace with no console instances it still hides the console and shows the existing \u0027This workspace has no terminals.\u0027 empty state.",
      "acceptance": [
        "Choosing the x on the \u003E_ Console tab hides the console group and leaves another workspace tab showing, when another tab is open.",
        "After choosing x, every console that was listed is still running.",
        "After choosing x, each hidden console still shows its previous scrollback when it is shown again.",
        "Choosing x never shows a close or stop confirmation, even when a shell is running.",
        "In a workspace with no console instances, choosing x hides the console group and shows the \u0027This workspace has no terminals.\u0027 empty state.",
        "After choosing x, the \u003E_ Console tab can be brought back with Reopen Console (R7) with every console still running and its scrollback intact."
      ],
      "rationale": "The developer wants the console out of the way without losing running shells or their output, so the tab\u0027s x must hide the console group rather than stop any shell, and must still work in a workspace with no consoles.",
      "derivedFrom": "",
      "edgeCases": [
        "A shell that is mid-command when the console is hidden keeps running and keeps producing output while hidden.",
        "Showing the console again restores each shell\u0027s previous scrollback rather than starting a new shell.",
        "In a workspace with no consoles, choosing x reveals the empty state without creating or starting any console.",
        "Hiding the console group does not stop any console instance listed in the side list.",
        "Choosing x when the \u003E_ Console tab is the only open tab leaves no tabs open, so the \u0027No tabs open\u0027 note with Reopen Console appears (R7)."
      ],
      "pitfalls": [
        "Reusing the close/stop path would kill a running shell; the tab x must never stop a console.",
        "In a workspace with no consoles, choosing x must still hide the console rather than silently doing nothing.",
        "Removing the console tab from the strip must keep the xterms mounted and running, or reopening would lose scrollback."
      ],
      "rules": [],
      "facts": []
    },
    {
      "id": "R2",
      "text": "The x shown on workspace tabs is a real icon button rather than a font glyph: a drawn x geometrically centred inside a fixed flex-centred box, resting on a soft warm pill. On hover the pill warms a little, the x turns red (the same red the console side-list x uses), and it plays one short pop. With the system reduced-motion setting on it still changes colour on hover but does not animate. The same control is used on editor tabs, terminal tabs and the \u003E_ Console tab, while remaining unmistakably a close control.",
      "acceptance": [
        "The x is a drawn shape, not a font glyph, and is visually centred in its control with even space above, below, left and right.",
        "At rest the x sits on a soft warm pill.",
        "Hovering the x warms the pill, turns the x red using the same red as the console side-list x, and plays one short pop.",
        "Moving the pointer off the x returns it cleanly to its resting look without leaving a stuck hover state.",
        "With the system reduced-motion setting on, hovering the x warms the pill and turns the x red but plays no animation.",
        "The x still reads immediately as a close control and does not look like decoration or an unrelated icon.",
        "Every tab in the workspace strip that shows a close control uses the same restyled x, and its behaviour is unchanged: editor tabs close, terminal tabs hide without stopping their shell, and the \u003E_ Console tab x hides the console without stopping shells."
      ],
      "rationale": "The developer finds the current x ugly, asymmetrical and boring; they asked for a warm pill, a gentle pop and red on hover because the x is used constantly and should feel polished, delightful and warm while staying professional.",
      "derivedFrom": "",
      "edgeCases": [
        "A resting x that is not hovered shows no pop and no red, only the soft warm pill.",
        "The x stays visually centred when the tab strip is shown at different zoom levels or font sizes.",
        "With the system\u0027s reduced-motion setting on, the x still gives its warm/red colour response but does not animate.",
        "The pop does not move the x so far that it leaves its own hit area or overlaps neighbouring tab controls.",
        "Closing a terminal tab with the restyled x hides it without stopping its shell, just as before the restyle."
      ],
      "pitfalls": [
        "Leaving the x as a raw glyph centred only by line-height makes it depend on the font and can look asymmetric; the control must be visually centred regardless of the font.",
        "Making the x too playful can stop it reading as a close action; it must remain clear and professional.",
        "The restyle must not change what the x does: editor tabs still close, terminal tabs still hide without stopping, and the \u003E_ Console tab x still hides the console without stopping shells.",
        "Applying the new look must not inadvertently restyle or resize the side-list x, which is meant to stay as it is for now."
      ],
      "rules": [],
      "facts": []
    },
    {
      "id": "R3",
      "text": "Right-clicking any tab in a workspace\u0027s tab strip opens a context menu for that tab. Every menu contains the items shared by every tab followed by the items specific to that tab\u0027s kind - terminal tab, \u003E_ Console group, or editor tab. The shared items are Copy tab name, Close, Close others, Close all, Close to the left and Close to the right, and their labels can be overridden per kind (the \u003E_ Console menu says Hide console instead of Close). Kind-specific items are: terminal tab - Start, Stop, Restart; \u003E_ Console - New console; editor - Save, Save as..., Raw/Preview, Copy path, Copy relative path and Reveal in File Explorer. Choosing an item performs its action on the tab that was right-clicked, even when a different tab is selected. Items that cannot currently apply to that tab are shown disabled, and the menu closes on Escape, on choosing an item, or on clicking outside it.",
      "acceptance": [
        "Right-clicking a terminal tab, the \u003E_ Console tab, and an editor tab each opens a context menu.",
        "Every menu contains Copy tab name, Close, Close others, Close all, Close to the left and Close to the right.",
        "The terminal tab menu additionally contains Start, Stop and Restart; the \u003E_ Console menu additionally contains New console; the editor menu additionally contains Save, Save as..., Raw/Preview, Copy path, Copy relative path and Reveal in File Explorer.",
        "The \u003E_ Console menu labels its shared Close item as Hide console.",
        "Choosing an item acts on the tab that was right-clicked even when another tab is selected.",
        "An item that cannot apply to the tab\u0027s current state is shown disabled and does nothing when chosen.",
        "Escape, choosing an item, or clicking outside the menu closes it."
      ],
      "rationale": "The developer asked to roll tab context menus into this feature, wanted each tab type to offer its appropriate actions while sharing a common set, and then explicitly asked for Close others, Close all, Copy path, Copy relative path, Reveal in File Explorer and close-many actions such as close to the left and right.",
      "derivedFrom": "",
      "edgeCases": [
        "Right-clicking a tab does not change which tab is selected, yet the menu still targets the right-clicked tab.",
        "A tab whose kind has no specific items still shows the shared items.",
        "Opening the menu on a tab whose shell is starting or stopping reflects that tab\u0027s current enabled or disabled state, so Start and Stop are only available when they apply.",
        "Right-clicking a tab near the edge of the strip keeps the whole menu on screen.",
        "Opening the menu from the keyboard on a focused tab works the same as right-clicking, and focus returns to that tab when the menu closes.",
        "Close others, Close all, Close to the left and Close to the right act on the tabs relative to the right-clicked tab, and each affected tab follows its kind\u0027s close meaning (terminal tab hides, \u003E_ Console hides, editor tab closes)."
      ],
      "pitfalls": [
        "Reusing the strip\u0027s existing actions, which only act on the selected terminal, would perform the action on the wrong tab; every menu action must carry the right-clicked tab\u0027s identity.",
        "A per-kind menu that duplicates the shared items would drift; shared items must come from one place.",
        "Offering an action that a tab cannot perform as if it were available would mislead; such an item must be disabled or omitted.",
        "Batch close actions must not stop running terminal shells or the console group; for those kinds \u0027close\u0027 means hide, while it means close for editor tabs."
      ],
      "rules": [],
      "facts": []
    },
    {
      "id": "R4",
      "text": "The context menu is assembled from one shared item set that every tab inherits and a separate item set per tab kind. Adding a shared item makes it available on every tab\u0027s menu; adding a new tab kind or changing one kind\u0027s items touches only that kind\u0027s definition and no other tab\u0027s menu code. A kind can override a shared item\u0027s label (the \u003E_ Console menu labels Close as Hide console) or disable an item that does not apply, without affecting the other kinds.",
      "acceptance": [
        "A shared item appears on the menus of all tab kinds without adding it to each kind separately.",
        "A kind\u0027s own items are defined in one place for that kind.",
        "Adding a new tab kind does not require editing the definitions of the existing kinds.",
        "The menu for a tab kind with no specific items shows only the shared items.",
        "Overriding one shared item\u0027s label or enabled state for one kind leaves that item unchanged on the other kinds."
      ],
      "rationale": "The developer explicitly asked for an extensible framework with custom per-kind items and shared items that every tab inherits, so future tabs do not require duplicating menu code.",
      "derivedFrom": "",
      "edgeCases": [
        "A newly added tab kind with no specific items still gets the shared items.",
        "Removing or renaming a shared item removes it from every tab\u0027s menu consistently.",
        "A shared item that does not apply to a particular kind can be disabled for that kind without breaking the other kinds.",
        "A shared item whose label is overridden for one kind keeps its default label on the other kinds."
      ],
      "pitfalls": [
        "Copying the shared items into each kind\u0027s definition makes them drift; shared items must have a single source.",
        "Hard-coding one full menu per tab kind makes adding a kind a multi-file change; the per-kind difference must be isolated."
      ],
      "rules": [],
      "facts": []
    },
    {
      "id": "R5",
      "text": "A terminal tab in a workspace strip carries a close control (x). Choosing it hides that terminal\u0027s tab without stopping or restarting the shell, without a prompt, and without changing the saved workspace configuration. A running shell keeps running and keeps producing output while its tab is hidden; a stopped shell stays stopped.",
      "acceptance": [
        "After choosing x on a terminal tab, that tab is no longer shown in the workspace strip.",
        "A terminal that was running when its tab was closed is still running afterwards.",
        "After choosing x, the terminal is not stopped, restarted or otherwise changed.",
        "Choosing x on a terminal tab never shows a close or stop confirmation, even when the shell is running.",
        "Closing a terminal tab does not change the saved workspace configuration.",
        "A terminal whose tab is closed still appears in the sidebar tree.",
        "A running terminal keeps producing output while its tab is hidden."
      ],
      "rationale": "The developer asked why terminal tabs could not be closed and said they should behave like the console tab: close without stopping a running shell, so the tree keeps the terminal and its true state.",
      "derivedFrom": "",
      "edgeCases": [
        "A shell that is mid-command when its terminal tab is closed keeps running and keeps producing output while hidden.",
        "Starting or stopping a terminal while its tab is closed updates that terminal\u0027s state in the tree.",
        "A stopped terminal whose tab is closed stays stopped in the tree, not removed.",
        "Closing the same terminal tab a second time does nothing more."
      ],
      "pitfalls": [
        "Reusing the Edit workspace removal path would stop the shell and drop it from the tree; the tab x must hide instead.",
        "Closing a terminal tab must not prompt, even when the shell is running.",
        "Closing a terminal tab must not write the closed state into the saved workspace, which the developer says must not change."
      ],
      "rules": [],
      "facts": []
    },
    {
      "id": "R6",
      "text": "The sidebar workspace tree keeps showing every terminal whether or not its strip tab is closed, with the same live state it already shows: green while running, orange while starting or stopping, grey when stopped, and red for failed or exited-with-error. Choosing a terminal in the tree reopens its strip tab without starting, restarting or otherwise changing the shell. Which terminal tabs are closed is kept for the current session only and is not saved into the workspace.",
      "acceptance": [
        "A terminal whose strip tab is closed still appears in the tree.",
        "The tree\u0027s state dot for a terminal whose tab is closed matches the shell\u0027s actual state (green running, orange starting/stopping, grey stopped, red failed).",
        "Choosing a terminal whose tab is closed reopens its tab without starting or restarting the shell.",
        "Reopening a hidden running terminal shows its existing output rather than a fresh shell.",
        "Closing a terminal tab does not remove the terminal from the tree or from the saved workspace.",
        "Restarting the app shows every terminal tab again, because the closed set lasted only for the session."
      ],
      "rationale": "The developer explicitly wanted the tree to keep showing the correct state after a terminal tab is closed - grey for stopped, green for running and orange for stopping - so the terminal and its condition must remain visible and reachable.",
      "derivedFrom": "",
      "edgeCases": [
        "A running terminal with a closed tab keeps updating its green/orange dot as it starts and stops.",
        "Reopening a closed stopped terminal shows it stopped, not started.",
        "With every terminal tab closed, the tree still lists every terminal.",
        "A failed terminal with a closed tab shows its red state in the tree."
      ],
      "pitfalls": [
        "Treating a closed tab as a deleted terminal would remove it from the tree or stop it.",
        "Persisting the closed set into the saved workspace would change the configuration the developer says must not change.",
        "Reopening a terminal from the tree must clear its closed flag so its tab actually reappears."
      ],
      "rules": [],
      "facts": []
    },
    {
      "id": "R7",
      "text": "When a workspace\u0027s tab strip has no open tabs, it shows a \u0027No tabs open\u0027 note with a Reopen Console button. Choosing Reopen Console brings the \u003E_ Console tab back into the strip and shows the console group without starting, restarting or stopping any shell; running consoles keep running and every console keeps its scrollback. A workspace with zero terminals keeps the existing \u0027This workspace has no terminals.\u0027 state with its Add a terminal button instead of the \u0027No tabs open\u0027 note.",
      "acceptance": [
        "Closing the last open tab in a workspace leaves the strip showing a \u0027No tabs open\u0027 note with a Reopen Console button.",
        "Choosing Reopen Console brings the \u003E_ Console tab back into the strip and shows the console group.",
        "Reopen Console does not start, restart or stop any shell; a running console is still running afterwards and a stopped console stays stopped.",
        "Consoles that were running keep their previous scrollback after Reopen Console.",
        "A workspace with zero terminals shows the existing \u0027This workspace has no terminals.\u0027 state with Add a terminal instead of the \u0027No tabs open\u0027 note."
      ],
      "rationale": "The developer answered what the main area shows after the last tab is closed: a \u0027No tabs open\u0027 note with a Reopen Console button, so the workspace is never a blank void and the console can be brought back.",
      "derivedFrom": "",
      "edgeCases": [
        "With every terminal and editor tab closed and the console tab hidden, the \u0027No tabs open\u0027 note shows and Reopen Console is the way back to the console from the strip.",
        "After Reopen Console, the \u003E_ Console tab is the only open tab and the console group is shown.",
        "Reopening the console when all consoles are stopped shows the console group with each console stopped, not started.",
        "Closing the last tab in a zero-terminal workspace shows the existing \u0027This workspace has no terminals.\u0027 state, not the \u0027No tabs open\u0027 note."
      ],
      "pitfalls": [
        "Reopen Console must not start or restart shells; it only brings the console group tab back.",
        "The \u0027No tabs open\u0027 note must not replace the existing zero-terminal empty state, which has its own Add a terminal action.",
        "Removing the console tab must keep the xterms mounted and running, or reopening would lose scrollback."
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
      "note": "The change is workspace UI behaviour and a visual restyle; no distinct user, role or permission has been discussed."
    },
    {
      "topic": "data",
      "status": "assumed",
      "note": "Closing a terminal tab or the \u003E_ Console tab must not change the saved workspace. A session-only set of closed terminal ids and a console-tab-hidden flag per workspace is the assistant\u0027s proposed state, not persisted and not part of the workspace configuration; the developer has not specified it."
    },
    {
      "topic": "permissions",
      "status": "open",
      "note": "Who may use the tab controls and context-menu actions has not been discussed."
    },
    {
      "topic": "validation",
      "status": "not-applicable",
      "note": "The x and the context-menu items take no typed input, so there is nothing to validate."
    },
    {
      "topic": "states",
      "status": "answered",
      "note": "Agreed: a workspace with no open tabs shows \u0027No tabs open\u0027 with a Reopen Console button, while a workspace with zero terminals keeps \u0027This workspace has no terminals.\u0027 \u002B Add a terminal. Hide success (shells keep running, tree keeps true state), the restyle\u0027s resting/hover/reduced-motion states, and menu open/close/disabled states are as previously agreed."
    },
    {
      "topic": "duplicates",
      "status": "not-applicable",
      "note": "Hiding a tab or opening a menu creates no record, so duplicates do not arise; closing an already-closed tab does nothing more."
    },
    {
      "topic": "volume",
      "status": "not-applicable",
      "note": "The change acts on tabs the workspace already has and introduces no stored list, search, sort or paging; Close all and the other batch actions simply act on existing tabs."
    },
    {
      "topic": "deletion",
      "status": "answered",
      "note": "Closing a terminal tab or the \u003E_ Console tab only hides/removes the tab for the session: shells keep running and the tree keeps terminals with their true state, and Reopen Console brings the console tab back. Editor tabs still close, and batch editor closes send unsaved text to the bin; closing never stops a running terminal shell or the console group."
    },
    {
      "topic": "privacy",
      "status": "not-applicable",
      "note": "The controls only toggle visibility of tabs that already exist and copy file paths to the clipboard; they add no storage, copying or sharing of console output."
    },
    {
      "topic": "quality",
      "status": "assumed",
      "note": "The developer did not state accessibility expectations; the playful pop is assumed to respect the app\u0027s reduced-motion setting, and opening the menu by keyboard with focus return is assumed from the assistant\u0027s proposal. Batch-close reliability and performance were not discussed."
    }
  ],
  "assumptions": [
    "The developer\u0027s \u0027warm pill, gentle pop, red on hover\u0027 is read as: a soft warm pill behind the x at rest; on hover the pill warms, the x turns the same red as the side-list x, and a single short pop plays; with reduced motion the colour change stays but motion is suppressed.",
    "The pop is about 140ms scale/fade, the app\u0027s usual pattern; the exact timing and motion are left to implementation.",
    "The restyle applies to the x close control on every workspace-strip tab, now including terminal tabs; the side-list x keeps its current look unless the developer later asks for the two to match.",
    "The rest of the tab body keeps its current look; only the x is restyled unless the developer asks for more.",
    "The assistant\u0027s proposed split is the working interpretation: the \u003E_ Console tab x (and Close / Close all) removes the console group tab for the session while every shell stays mounted and running, Reopen Console brings the tab back, and ConsoleNav\u0027s Hide console remains a panel-only hide that leaves the tab in place; the developer has not yet confirmed this split.",
    "The precedence between the \u0027No tabs open\u0027 note and the existing \u0027This workspace has no terminals.\u0027 state is read as: a workspace with zero terminals keeps the zero-terminal state; the \u0027No tabs open\u0027 note appears when a workspace with terminals has no open tabs.",
    "Whether ConsoleNav\u0027s Hide console button should be enabled in an empty workspace is still unconfirmed; the assistant now proposes it stays the panel-only hide and remains disabled there, with Reopen Console as the strip-level path.",
    "The context-menu item catalogue requested by the developer is treated as confirmed for the shared items and the editor extras; the exact gating of Start/Stop/Restart, the label overrides, and which items are disabled per state are the assistant\u0027s proposal.",
    "Right-clicking a tab does not change the selected tab; the menu acts on the right-clicked tab. The developer has not confirmed whether right-click should select first, so this is assumed.",
    "The context menu opens by right-click and by the keyboard menu key or Shift\u002BF10 on a focused tab, and returns focus to that tab when it closes; only the assistant proposed this.",
    "Menu ordering is shared items first and then the kind\u0027s own items, even though a kind may override a shared item\u0027s label; the exact order is treated as flexible.",
    "A menu item\u0027s enabled or disabled state follows whether that action applies to the tab\u0027s current state, per the assistant\u0027s proposal.",
    "Closing a terminal tab hides it without stopping or prompting, and the closed set is kept for the current session only per workspace; the developer asked for the hide-without-stop behaviour but did not specify session-only storage.",
    "Choosing a terminal in the sidebar tree reopens its closed tab; this reopen path is the assistant\u0027s proposal, not an explicit developer statement.",
    "Close others, Close all, Close to the left and Close to the right are treated as hiding terminal tabs and the console group and closing editor tabs; the developer asked for these actions but did not spell out each kind\u0027s effect, so this mapping is assumed from the assistant\u0027s proposal.",
    "The separate global editor tab strip is left for a follow-up unless the developer asks; the assistant now proposes including it with editor items only, but it is not treated as agreed."
  ],
  "roles": [],
  "outOfScope": [
    "Changing how individual consoles are closed from the console side list; the side-list x keeps its current look and keeps asking before stopping a running console.",
    "Closing or stopping any shell from the \u003E_ Console tab; its x only hides the console group.",
    "Stopping or deleting a terminal when its strip tab is closed; closing a terminal tab only hides it and the tree keeps it.",
    "Restyling the rest of the tab body or tab strip beyond the x; the assistant offered this only if asked.",
    "Wiring the same context menu into the separate global editor tab strip; the assistant now proposes including it with editor items only, but the developer has not confirmed it.",
    "A shared Edit workspace... menu item; the assistant offered it as optional and the developer has not confirmed it.",
    "Deciding whether the existing Hide console button should be enabled in an empty workspace; the assistant proposed enabling it so both hide paths agree, but the developer has not confirmed that.",
    "Turning ConsoleNav\u0027s Hide console into an action that removes the \u003E_ Console tab from the strip; the assistant proposes it stays a panel-only hide that leaves the tab in place, but the developer has not confirmed it."
  ],
  "nonFunctional": [
    {
      "area": "accessibility",
      "statement": "The restyled x respects the system reduced-motion setting: with reduced motion on it changes colour on hover but does not animate.",
      "acceptance": "With prefers-reduced-motion enabled, hovering the x warms the pill and turns the x red without any scale/fade animation."
    },
    {
      "area": "accessibility",
      "statement": "The tab context menu can be opened from the keyboard on a focused tab and returns focus to that tab when it closes.",
      "acceptance": "With a tab focused, pressing Shift\u002BF10 opens its context menu; pressing Escape closes it and returns focus to the same tab."
    }
  ],
  "risks": [
    "The developer said the no-tabs state is a \u0027No tabs open\u0027 note with a Reopen Console button, but the assistant\u0027s proposed mechanics - that the x and Close/Close all remove the \u003E_ Console tab for the session, that Reopen Console brings it back, and that ConsoleNav\u0027s Hide console stays a panel-only hide leaving the tab in place - are still awaiting the developer\u0027s confirmation.",
    "Whether a zero-terminal workspace whose console tab is closed shows \u0027No tabs open\u0027 or keeps \u0027This workspace has no terminals.\u0027 is the assistant\u0027s reading; the developer only said there is a \u0027No tabs open\u0027 note with Reopen Console.",
    "Closing a terminal tab by hiding it, keeping the closed set only for the session, and reopening by choosing the terminal in the tree are the assistant\u0027s proposed mechanics; the developer has not confirmed the reopen path or that the closed set should not persist.",
    "The developer\u0027s \u0027behave the same way as console tabs\u0027 could be read as changing the side-list console x; the assistant kept the side-list x stopping the shell, which the developer has not explicitly confirmed.",
    "Batch close actions (Close others, Close all, Close to the left, Close to the right) are requested, but exactly which tabs each affects and how \u0027close\u0027 maps per kind are the assistant\u0027s proposal; the developer has not confirmed each behaviour.",
    "The assistant now proposes putting the same context menu on the global editor tab strip with editor items only; the developer has not confirmed it.",
    "The assistant\u0027s concrete pop (about 140ms scale/fade) and the drawn, flex-centred x are its interpretation of the developer\u0027s \u0027warm pill, gentle pop, red on hover\u0027; the exact timing and motion are not pinned down.",
    "The side-list x is intentionally left unchanged and will look slightly different and larger than the strip x; the developer may later want them matched.",
    "The requested feel (playful, delightful, warm, inviting, professional) is subjective; without a concrete reference the first version may not match what the developer has in mind.",
    "The assistant proposed a \u0027New console\u0027 item for the \u003E_ Console menu; what it creates and how it relates to the existing add-terminal flow is not specified.",
    "Whether the separate global editor tab strip should get the same context menu is undecided and may add work later."
  ],
  "tensions": [
    {
      "requirements": [
        "R3",
        "R4"
      ],
      "scenario": "R3 wants every menu to show only actions that fit the tab kind, while R4 wants one shared item set that every tab inherits. Shared items such as Close all and Close to the left must hide terminal tabs, hide the console group and close editor tabs, so the more items are shared the more each kind needs its own label or effect mapping."
    }
  ],
  "glossary": [
    "\u003E_ Console tab: the fixed tab in a workspace\u0027s tab strip that opens/focuses the console group; it is not itself a shell, and its x now hides it from the strip for the session while the consoles keep running, with Reopen Console bringing it back.",
    "Console group: the collection of consoles shown by the \u003E_ Console tab; it is never started itself.",
    "Console instance: an individual shell listed in the console side list.",
    "Workspace strip: the row of tabs at the top of a workspace, shared by the \u003E_ Console tab, terminal tabs and editor tabs.",
    "Terminal tab: a tab in the workspace strip that represents a console instance as workspace configuration; it is started, stopped and restarted, removed through Edit workspace rather than deleted from the strip, and its own close x now hides the tab for the session without stopping the shell.",
    "Closed terminal tab: a terminal whose strip tab has been hidden for the current session; the terminal stays in the tree, keeps running if it was running, and reopens when the terminal is chosen in the tree.",
    "Editor tab: a tab in the workspace strip that opens a file in the editor and can be saved, saved as, previewed or closed.",
    "Tab close x: the x at the right of a tab in the workspace strip, restyled as a drawn icon button on a warm pill; on editor tabs it closes the tab, on terminal tabs it hides the tab without stopping the shell, and on the \u003E_ Console tab it hides the console group.",
    "No tabs open note: the note shown in a workspace strip when no tabs are open, carrying a Reopen Console button.",
    "Reopen Console: the button in the \u0027No tabs open\u0027 note that brings the \u003E_ Console tab back without starting, stopping or restarting any shell.",
    "Hide console: the existing action that hides the console panel while the consoles stay mounted and running; the \u003E_ Console tab x reuses the hide-and-keep-running behaviour.",
    "Empty-workspace state: the existing \u0027This workspace has no terminals.\u0027 message with an \u0027Add a terminal\u0027 button, shown when a workspace has no consoles and the console is not selected.",
    "Warm pill: the soft rounded background behind the restyled strip x at rest, which warms on hover.",
    "Pop: the one short scale/fade animation the restyled x plays on hover, suppressed when reduced motion is on.",
    "Side-list x: the separate close control in the console side list, which keeps its current look and its red-on-hover response and still asks before stopping a running console.",
    "Tab context menu: the menu opened by right-clicking a tab in the workspace strip, made of shared items plus items specific to that tab kind.",
    "Shared item: a context-menu item that appears on every tab regardless of kind, namely Copy tab name, Close, Close others, Close all, Close to the left and Close to the right, with labels that can be overridden per kind.",
    "Kind-specific item: a context-menu item that appears only for one tab kind: terminal Start, Stop and Restart; \u003E_ Console New console; editor Save, Save as, Raw/Preview, Copy path, Copy relative path and Reveal in File Explorer.",
    "Batch close: Close others, Close all, Close to the left and Close to the right, which act on the tabs around the right-clicked tab and follow each kind\u0027s close meaning (terminal hide, console hide, editor close).",
    "Menu target: the tab a context menu was opened on; its actions act on that tab even if another tab is selected."
  ]
}
```

## What was said since you last looked

**Developer:** Remove the Console tab; Reopen Console brings it back

**Assistant:** Settled, thank you. So the >_ Console tab becomes session-removable: its × and Close/Close all take the group tab out of the strip, every shell stays mounted and running, ConsoleNav's Hide console stays the panel-only hide that leaves the tab in place, and Reopen Console puts the tab back. Removing it moves the selection off it the same way closing a tab does, so the 'No tabs open' note with Reopen Console shows when it was the only tab.

One gap falls out of this. Once the Console tab is gone and no longer selected, ConsoleNav is not rendered at all — it only shows while the console is selected (App.tsx:1023, App.tsx:506). So the only Reopen Console path is the 'No tabs open' note, which appears only when every tab is closed. If a terminal tab is still open, there is currently no way back to the Console. The question below is how you want it reachable.

## What the assistant has confirmed in the code

- The >_ Console tab in the workspace strip has no close control, while editor tabs in the same strip do have an x.
- Hiding the console is implemented by selecting a terminal; the console xterms stay mounted and running, only visually hidden.
- In the side list, the first console's close button is deliberately disabled with the title 'The first console always stays open'; every later console closes normally.
- The BRS specifies Console as the last fixed tab of a workspace and says console instances close with x (asking first if running), but says nothing about closing the Console tab group itself.
- The Console group has no x because hiding, not closing, is the intended behaviour; the developer confirmed hide-and-keep-running.
- The >_ Console tab in the strip is the tab group, not a shell: it is 'never started itself' and selecting it only opens/focuses the group; individual consoles are closed from ConsoleNav, not the strip.
- Hiding the strip Console group is a separate mechanism from closing: selecting another tab or Hide console hides it while the xterms stay mounted and running (R8); selecting a terminal is the documented hide path.
- Hiding the console works by selecting a terminal; in a workspace with zero terminals there is no target, so Hide console is disabled and the console cannot currently be hidden.
- Selecting an editor tab also visually hides the console while the console stays the selected terminal underneath, because the editor takes tab priority.
- The empty-workspace state is the EmptyState 'This workspace has no terminals.' with an 'Add a terminal' button, rendered only when the workspace has zero terminals, the console is not selected, and no workspace editor is active.
- Hiding the console currently works by selecting the workspace's first terminal; with zero terminals hideConsole does nothing and the ConsoleNav Hide console button is disabled with 'Only workspace: this workspace has no terminals.'
- To hide with zero terminals the selection must be cleared, not moved to a terminal: selectedTerminalId falls back to terminals[0] ?? null, and the code already uses an empty string to mean no selection, so clearing yields null and onConsole becomes false.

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

Write one JSON object to `D:\work\nyingi\code\systems\lite-commander\.devteam\talk\t-20261130-070820-fd44\requirements.json` and write nothing else, in this shape:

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
