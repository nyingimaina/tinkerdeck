An app is being built. Explain one piece of it to a person who has never written code.

The piece: TabCloseButton (src/features/terminals/TabCloseButton.tsx) — it is planned and not built yet
It serves these requirements:
- The >_ Console tab in a workspace strip carries a close control (x), like the editor tabs in the same strip. Choosing it removes the console group tab from the strip for the session without closing, stopping or prompting; every console keeps running and keeps its scrollback, and the tab can be brought back with Reopen Console (R7). Removing the tab moves the selection off it the same way closing a tab does, so if it was the only open tab the 'No tabs open' note with Reopen Console appears. In a workspace with no console instances it still removes the console tab and shows the existing 'This workspace has no terminals.' empty state.
- The x shown on workspace tabs is a real icon button rather than a font glyph: a drawn x geometrically centred inside a fixed flex-centred box, resting on a soft warm pill. On hover the pill warms a little, the x turns red (the same red the console side-list x uses), and it plays one short pop. With the system reduced-motion setting on it still changes colour on hover but does not animate. The same control is used on editor tabs, terminal tabs and the >_ Console tab, while remaining unmistakably a close control.

Say what the person will see or be able to do because of it, and why it matters. Say it in the future tense: it does not exist yet.
Rules: no code; no technical words (if one is unavoidable, explain it in the same sentence); plain short sentences; at most 100 words; do not invent features that are not listed above.

Write your answer to D:\work\nyingi\code\systems\lite-commander\.devteam\runs\20261214-233456\explain\part-45AE2CB37A706BEF.json as a JSON object with one text field named "story". Write nothing else.