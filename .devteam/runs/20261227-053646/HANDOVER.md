# Handover: Syntax checking in the editor for Dart, JS/TS, C# and SQL

Run `20261227-053646` · Stopped at Define · 2 agent sessions · $0.04

**Why it ended:** stopped by web:dashboard

## What was asked

> # Syntax checking in the editor for Dart, JS/TS, C# and SQL
> 
> This request comes from a conversation with the developer about their app.
> Anything marked suspected or not checked is a guess: confirm it in the code before building on it.
> 
> ## What this is about
> The built-in text editor (CodeMirror 6) does not show syntax errors in the code files the developer edits; they want syntax checking for Dart, JavaScript/TypeScript, C# and SQL as a first version. They want to reuse existing, already-built parsers or tools rather than write new checkers, and want the most resource-efficient solution that still gives good feedback. The conversation did not settle whether the first version should run in-editor syntax-only checks or call checkers installed on the machine.
> 
> ## What to build or fix
> 
> ### 1. Syntax checking in the editor for Dart, JS/TS, C# and SQL (confirmed)
> Show syntax-error markers in the editor for Dart, JavaScript/TypeScript (js/jsx/mjs/cjs/ts/tsx/mts/cts), C# (cs/csx) and SQL files, starting with these four languages. The editor already loads language support lazily by filename through @codemirror/language-data (CodeSurface.tsx:16, configureLanguage at CodeSurface.tsx:477-494), and @codemirror/lint is available to draw squiggles and the lint panel (package.json:19; package-lock.json:734-743); what is missing is a diagnostic source feeding it. Reuse existing parsers/tools rather than hand-writing a checker: the existing Lezer parsers cover JS/TS and SQL, but the language-data bundle has no Dart or C# parser (package-lock.json:699-721), even though both are recognised file kinds (src/state/fileKinds.ts:28,29). For Dart and C# use another existing parser (for example a lazy-loaded tree-sitter WASM grammar) or an installed checker; the conversation suggested in-editor syntax-only checks with @codemirror/lint plus existing parsers plus small lazy-loaded Dart/C# grammars as the lightest option. The lighter alternative discussed is calling already-installed checkers (tsc, dart analyze, dotnet/csc, sqlfluff) from Rust in the background, but that only works where those tools exist and needs a project context. Do not pull in full VS Code language servers: language servers are explicitly excluded by the editor's requirements (BRS-app-launcher.md:358), and the editor must stay light with language support loaded only on first use (BRS-app-launcher.md:349). Expected behaviour: a supported file with a syntax error shows a marker at the offending place; fixing it clears the marker; empty files and unsupported file types show no errors and cause no failure; checking stays lazy per language and does not block typing or leave a long-running process in the default mode.
> 
> Evidence:
> - src/features/editor/CodeSurface.tsx:16 — imports @codemirror/language-data languages
> - src/features/editor/CodeSurface.tsx:477-494 — configureLanguage loads language support lazily by filename
> - package.json:19 — @codemirror/lint present
> - package-lock.json:734-743 — @codemirror/lint 6.9.8
> - package-lock.json:699-721 — language-data dependency list has JS/TS and SQL parsers, no Dart or C#
> - src/state/fileKinds.ts:28,29,34 — csharp, dart and sql recognised as file kinds
> - BRS-app-launcher.md:349 — editor must stay light; language modules loaded on first use only
> - BRS-app-launcher.md:358 — language servers and project-wide search are not included by decision
> - conversation: developer asked for syntax checking starting with dart, js/ts, c#, sql, preferring borrowed existing tools and resource efficiency; reply recommended in-editor syntax-only checks over external tools
> 
> ## Not part of this
> - Languages other than Dart, JavaScript/TypeScript, C# and SQL in the first version.
> - VS Code language servers/extensions and other full language-server features (TypeScript server, Roslyn/OmniSharp, Dart analysis server, SQL LSP) — excluded by BRS-app-launcher.md:358.
> - Type checking, unresolved-name checking, refactoring and code completion if the first version is syntax-only (the recommendation in the conversation was syntax-only).
> - Writing hand-rolled language parsers from scratch.
> 
> ## Not settled yet (do not treat as fact)
> - Which checking approach is wanted for the first version: in-editor syntax-only checks with bundled parsers (recommended in the reply) or calling installed checkers (tsc, dart analyze, dotnet/csc, sqlfluff) from Rust in the background? The developer did not answer this choice.
> - Are syntax-only errors enough, or are type/semantic errors also expected?
> - For Dart and C#, which existing parser or grammar to reuse (e.g. tree-sitter WASM) and its size/licence were not checked; N5 remains an open hypothesis.
> - If external checkers are chosen, whether tsc, dart, dotnet/csc and sqlfluff are installed on the user's machine and how project context is found was not discussed.
> - How diagnostics are displayed beyond the CodeMirror lint layer (squiggle/panel/status count) was not agreed.
> 
> ## Requirements agreed in the conversation
> 
> The developer and the assistant already agreed these while talking. Build on them; do not ask again what they settle.
> 
> - **R1**: The code editor checks code files for syntax errors in Dart, JavaScript/TypeScript, C# and SQL, for a first version covering those four languages.
>   - Done when: A Dart, JavaScript/TypeScript, C# or SQL file containing a syntax error shows an error marker at the offending place in the editor
>   - Done when: The same file with the error corrected shows no error marker
> - **R2**: Syntax checking reuses existing, already-built parsers or tools rather than writing new language checkers.
>   - Done when: For each supported language the diagnostic source is an existing library or tool, not a hand-written checker
>   - Done when: No new language parser is written from scratch for any of the four languages
> - **R3**: Syntax checking is light on machine resources: it avoids extra background processes or extra bundled weight when a lighter existing option exists.
>   - Done when: Syntax feedback for a typical file arrives without a noticeable delay while typing
>   - Done when: The syntax-checking feature does not start a long-running background process for its default mode
> 
> Not part of this: Languages other than Dart, JavaScript/TypeScript, C# and SQL in the first version; Type checking, unresolved-name checking, refactoring or code completion (language-server features)
> 
> <!--devteam-requirements:eyJzdW1tYXJ5IjoiVGhlIGJ1aWx0LWluIGNvZGUgZWRpdG9yIHNob3VsZCBjaGVjayB0aGUgY29kZSBmaWxlcyBhIHVzZXIgZWRpdHMgZm9yIHN5bnRheCBlcnJvcnMsIHN0YXJ0aW5nIHdpdGggRGFydCwgSmF2YVNjcmlwdC9UeXBlU2NyaXB0LCBDIyBhbmQgU1FMLiBUaGUgZGV2ZWxvcGVyIHdhbnRzIHRvIHJldXNlIGV4aXN0aW5nLCBhbHJlYWR5LWJ1aWx0IHBhcnNlcnMgb3IgdG9vbHMgcmF0aGVyIHRoYW4gd3JpdGUgbmV3IGNoZWNrZXJzLCBhbmQgd2FudHMgdGhlIHJlc3VsdCB0byBiZSBsaWdodCBvbiBtYWNoaW5lIHJlc291cmNlcyB3aGlsZSBzdGlsbCBkb2luZyBhIGdvb2Qgam9iLiBUaGUgZmVhdHVyZSBpcyBzdGlsbCBiZWluZyBzY29wZWQ6IHRoZSBkZXZlbG9wZXIgaGFzIG5vdCB5ZXQgY2hvc2VuIGJldHdlZW4gaW4tZWRpdG9yIHN5bnRheC1vbmx5IGNoZWNrcyBhbmQgY2FsbGluZyBleHRlcm5hbCB0b29scy4iLCJyZXF1aXJlbWVudHMiOlt7ImlkIjoiUjEiLCJ0ZXh0IjoiVGhlIGNvZGUgZWRpdG9yIGNoZWNrcyBjb2RlIGZpbGVzIGZvciBzeW50YXggZXJyb3JzIGluIERhcnQsIEphdmFTY3JpcHQvVHlwZVNjcmlwdCwgQyMgYW5kIFNRTCwgZm9yIGEgZmlyc3QgdmVyc2lvbiBjb3ZlcmluZyB0aG9zZSBmb3VyIGxhbmd1YWdlcy4iLCJhY2NlcHRhbmNlIjpbIkEgRGFydCwgSmF2YVNjcmlwdC9UeXBlU2NyaXB0LCBDIyBvciBTUUwgZmlsZSBjb250YWluaW5nIGEgc3ludGF4IGVycm9yIHNob3dzIGFuIGVycm9yIG1hcmtlciBhdCB0aGUgb2ZmZW5kaW5nIHBsYWNlIGluIHRoZSBlZGl0b3IiLCJUaGUgc2FtZSBmaWxlIHdpdGggdGhlIGVycm9yIGNvcnJlY3RlZCBzaG93cyBubyBlcnJvciBtYXJrZXIiXSwicmF0aW9uYWxlIjoiVGhlIGRldmVsb3BlciB3YW50cyB0aGUgZWRpdG9yIHRvIHBvaW50IG91dCBzeW50YXggbWlzdGFrZXMgaW4gdGhlIGxhbmd1YWdlcyB0aGV5IHdvcmsgd2l0aCwgc3RhcnRpbmcgd2l0aCB0aGlzIGluaXRpYWwgc2V0LiIsImRlcml2ZWRGcm9tIjoiIiwiZWRnZUNhc2VzIjpbIkFuIGVtcHR5IG9yIHdoaXRlc3BhY2Utb25seSBmaWxlIHNob3dzIG5vIHN5bnRheCBlcnJvcnMiLCJBIGZpbGUgd2hvc2UgdHlwZSBpcyBub3Qgb25lIG9mIHRoZSBmb3VyIHN1cHBvcnRlZCBsYW5ndWFnZXMgc2hvd3Mgbm8gc3ludGF4IGVycm9ycyBhbmQgbm8gZmFpbHVyZSIsIkEgZmlsZSB3aXRoIHNldmVyYWwgc3ludGF4IGVycm9ycyByZXBvcnRzIGVhY2ggb2YgdGhlbSwgbm90IGp1c3QgdGhlIGZpcnN0Il0sInBpdGZhbGxzIjpbIkNoZWNraW5nIG11c3Qgbm90IGJsb2NrIG9yIGxhZyB0eXBpbmcgaW4gdGhlIGVkaXRvciIsIkEgZmlsZSB0aGF0IGNhbm5vdCBiZSBwYXJzZWQgYXQgYWxsIG11c3Qgbm90IGNyYXNoIHRoZSBlZGl0b3Igb3IgbGVhdmUgc3RhbGUgbWFya2VycyBiZWhpbmQiXSwicnVsZXMiOltdLCJmYWN0cyI6W119LHsiaWQiOiJSMiIsInRleHQiOiJTeW50YXggY2hlY2tpbmcgcmV1c2VzIGV4aXN0aW5nLCBhbHJlYWR5LWJ1aWx0IHBhcnNlcnMgb3IgdG9vbHMgcmF0aGVyIHRoYW4gd3JpdGluZyBuZXcgbGFuZ3VhZ2UgY2hlY2tlcnMuIiwiYWNjZXB0YW5jZSI6WyJGb3IgZWFjaCBzdXBwb3J0ZWQgbGFuZ3VhZ2UgdGhlIGRpYWdub3N0aWMgc291cmNlIGlzIGFuIGV4aXN0aW5nIGxpYnJhcnkgb3IgdG9vbCwgbm90IGEgaGFuZC13cml0dGVuIGNoZWNrZXIiLCJObyBuZXcgbGFuZ3VhZ2UgcGFyc2VyIGlzIHdyaXR0ZW4gZnJvbSBzY3JhdGNoIGZvciBhbnkgb2YgdGhlIGZvdXIgbGFuZ3VhZ2VzIl0sInJhdGlvbmFsZSI6IlRoZSBkZXZlbG9wZXIgYXNrZWQgdG8gYm9ycm93IHRvb2xzIHRoYXQgd2VyZSBhbHJlYWR5IGJ1aWx0IChmb3IgZXhhbXBsZSBmcm9tIHRoZSBWUyBDb2RlIGVjb3N5c3RlbSkgaW5zdGVhZCBvZiByb2xsaW5nIG5ldyBzb2x1dGlvbnMuIiwiZGVyaXZlZEZyb20iOiIiLCJlZGdlQ2FzZXMiOlsiQSBsYW5ndWFnZSB3aXRoIG5vIHN1aXRhYmxlIGV4aXN0aW5nIHBhcnNlciBvciB0b29sIGlzIG5vdCBnaXZlbiBhIGhhbmQtcm9sbGVkIHBhcnNlcjsgdGhlIGdhcCBpcyByYWlzZWQgaW5zdGVhZCJdLCJwaXRmYWxscyI6WyJCb3Jyb3dpbmcgYSB0b29sIG11c3Qgbm90IHB1bGwgaW4gYSBmdWxsIFZTIENvZGUgbGFuZ3VhZ2Ugc2VydmVyLCB3aGljaCB0aGUgZWRpdG9yXHUwMDI3cyByZXF1aXJlbWVudHMgZXhjbHVkZSIsIkEgcGFyc2VyIHJldXNlZCBmcm9tIGFub3RoZXIgZWRpdG9yIG11c3QgYmUgY29tcGF0aWJsZSB3aXRoIHRoZSBlZGl0b3JcdTAwMjdzIGxpY2VuY2UgYW5kIGJ1bmRsaW5nIl0sInJ1bGVzIjpbXSwiZmFjdHMiOltdfSx7ImlkIjoiUjMiLCJ0ZXh0IjoiU3ludGF4IGNoZWNraW5nIGlzIGxpZ2h0IG9uIG1hY2hpbmUgcmVzb3VyY2VzOiBpdCBhdm9pZHMgZXh0cmEgYmFja2dyb3VuZCBwcm9jZXNzZXMgb3IgZXh0cmEgYnVuZGxlZCB3ZWlnaHQgd2hlbiBhIGxpZ2h0ZXIgZXhpc3Rpbmcgb3B0aW9uIGV4aXN0cy4iLCJhY2NlcHRhbmNlIjpbIlN5bnRheCBmZWVkYmFjayBmb3IgYSB0eXBpY2FsIGZpbGUgYXJyaXZlcyB3aXRob3V0IGEgbm90aWNlYWJsZSBkZWxheSB3aGlsZSB0eXBpbmciLCJUaGUgc3ludGF4LWNoZWNraW5nIGZlYXR1cmUgZG9lcyBub3Qgc3RhcnQgYSBsb25nLXJ1bm5pbmcgYmFja2dyb3VuZCBwcm9jZXNzIGZvciBpdHMgZGVmYXVsdCBtb2RlIl0sInJhdGlvbmFsZSI6IlRoZSBkZXZlbG9wZXIgYXNrZWQgZm9yIHRoZSBtb3N0IHJlc291cmNlLWVmZmljaWVudCBzb2x1dGlvbiB0aGF0IGlzIHN0aWxsIGdvb2QuIiwiZGVyaXZlZEZyb20iOiIiLCJlZGdlQ2FzZXMiOlsiT3BlbmluZyBhIGxhcmdlIGZpbGUgZG9lcyBub3QgZnJlZXplIHRoZSBlZGl0b3Igd2hpbGUgc3ludGF4IGNoZWNraW5nIHJ1bnMiLCJBIGxhbmd1YWdlIHdob3NlIHBhcnNlciBpcyBub3QgbmVlZGVkIGZvciB0aGUgb3BlbiBmaWxlIGlzIG5vdCBsb2FkZWQiXSwicGl0ZmFsbHMiOlsiSWYgYW4gZXh0ZXJuYWwgY2hlY2tlciBpcyB1c2VkLCBpdCBtdXN0IG5vdCBiZSBsZWZ0IHJ1bm5pbmcgYWZ0ZXIgdGhlIGNoZWNrIGZpbmlzaGVzIiwiUmVzb3VyY2UgdXNlIG11c3Qgbm90IGdyb3cgd2l0aCB0aGUgbnVtYmVyIG9mIGZpbGVzIG9wZW4gdGhhdCBhcmUgbm90IGJlaW5nIGVkaXRlZCJdLCJydWxlcyI6W10sImZhY3RzIjpbXX1dLCJxdWVzdGlvbnMiOltdLCJjb3ZlcmFnZSI6W3sidG9waWMiOiJ1c2VycyIsInN0YXR1cyI6Im9wZW4iLCJub3RlIjoiV2hvIHVzZXMgdGhlIGVkaXRvciBvciB3aGV0aGVyIHJvbGVzIGRpZmZlciBoYXMgbm90IGJlZW4gZGlzY3Vzc2VkLiJ9LHsidG9waWMiOiJkYXRhIiwic3RhdHVzIjoib3BlbiIsIm5vdGUiOiJXaGV0aGVyIGRpYWdub3N0aWNzIGFyZSBwZXJzaXN0ZWQgb3Igb25seSBoZWxkIGluIG1lbW9yeSBoYXMgbm90IGJlZW4gZGlzY3Vzc2VkLiJ9LHsidG9waWMiOiJwZXJtaXNzaW9ucyIsInN0YXR1cyI6Im9wZW4iLCJub3RlIjoiTm8gcGVybWlzc2lvbnMgb3Igc2hhcmluZyB3ZXJlIGRpc2N1c3NlZC4ifSx7InRvcGljIjoidmFsaWRhdGlvbiIsInN0YXR1cyI6Im9wZW4iLCJub3RlIjoiV2hhdCBjb3VudHMgYXMgYW4gZXJyb3IgZm9yIGVhY2ggbGFuZ3VhZ2UgYW5kIGhvdyBpdCBpcyBzaG93biAoc3F1aWdnbGUsIHBhbmVsLCBtZXNzYWdlKSBpcyBub3QgeWV0IGFncmVlZC4ifSx7InRvcGljIjoic3RhdGVzIiwic3RhdHVzIjoib3BlbiIsIm5vdGUiOiJMb2FkaW5nLCBjaGVja2luZywgZXJyb3IgYW5kIHN1Y2Nlc3MgZGlzcGxheSBzdGF0ZXMgd2VyZSBub3Qgc3BlY2lmaWVkLiJ9LHsidG9waWMiOiJkdXBsaWNhdGVzIiwic3RhdHVzIjoib3BlbiIsIm5vdGUiOiJIb3cgcmVwZWF0ZWQgb3IgY29uY3VycmVudCBjaGVja3Mgb24gdGhlIHNhbWUgZmlsZSBhcmUgaGFuZGxlZCB3YXMgbm90IGRpc2N1c3NlZC4ifSx7InRvcGljIjoidm9sdW1lIiwic3RhdHVzIjoib3BlbiIsIm5vdGUiOiJGaWxlIHNpemUgbGltaXRzIGFuZCBob3cgbWFueSBlcnJvcnMgYXJlIHJlcG9ydGVkIHdlcmUgbm90IGRpc2N1c3NlZC4ifSx7InRvcGljIjoiZGVsZXRpb24iLCJzdGF0dXMiOiJvcGVuIiwibm90ZSI6IkhvdyBlcnJvcnMgYXJlIGNsZWFyZWQgd2hlbiBhIGZpbGUgaXMgZml4ZWQsIGNsb3NlZCBvciBkZWxldGVkIHdhcyBub3QgZGlzY3Vzc2VkLiJ9LHsidG9waWMiOiJwcml2YWN5Iiwic3RhdHVzIjoib3BlbiIsIm5vdGUiOiJXaGV0aGVyIHNvdXJjZSBjb2RlIGxlYXZlcyB0aGUgbWFjaGluZSAoZS5nLiB2aWEgZXh0ZXJuYWwgdG9vbHMpIHdhcyBub3QgZGlzY3Vzc2VkLiJ9LHsidG9waWMiOiJxdWFsaXR5Iiwic3RhdHVzIjoiYW5zd2VyZWQiLCJub3RlIjoiRGV2ZWxvcGVyIGFza2VkIGZvciB0aGUgbW9zdCByZXNvdXJjZS1lZmZpY2llbnQgc29sdXRpb24gdGhhdCBpcyBzdGlsbCBnb29kLiJ9XSwiYXNzdW1wdGlvbnMiOltdLCJyb2xlcyI6WyJFZGl0b3IgdXNlcjogZWRpdHMgY29kZSBmaWxlcyBpbiB0aGUgYnVpbHQtaW4gdGV4dCBlZGl0b3IgYW5kIHNlZXMgc3ludGF4IGZlZWRiYWNrIl0sIm91dE9mU2NvcGUiOlsiTGFuZ3VhZ2VzIG90aGVyIHRoYW4gRGFydCwgSmF2YVNjcmlwdC9UeXBlU2NyaXB0LCBDIyBhbmQgU1FMIGluIHRoZSBmaXJzdCB2ZXJzaW9uIiwiVHlwZSBjaGVja2luZywgdW5yZXNvbHZlZC1uYW1lIGNoZWNraW5nLCByZWZhY3RvcmluZyBvciBjb2RlIGNvbXBsZXRpb24gKGxhbmd1YWdlLXNlcnZlciBmZWF0dXJlcykiXSwibm9uRnVuY3Rpb25hbCI6W3siYXJlYSI6InBlcmZvcm1hbmNlIiwic3RhdGVtZW50IjoiU3ludGF4IGNoZWNraW5nIHVzZXMgYXMgZmV3IG1hY2hpbmUgcmVzb3VyY2VzIGFzIHBvc3NpYmxlIHdoaWxlIHN0aWxsIGdpdmluZyBnb29kLCB0aW1lbHkgZmVlZGJhY2suIiwiYWNjZXB0YW5jZSI6IlR5cGluZyBpbiBhIHR5cGljYWwgZmlsZSBvZiB0aGUgc3VwcG9ydGVkIGxhbmd1YWdlcyBzdGF5cyByZXNwb25zaXZlLCBhbmQgbm8gbG9uZy1ydW5uaW5nIGNoZWNrZXIgcHJvY2VzcyBpcyBsYXVuY2hlZCBmb3IgdGhlIGRlZmF1bHQgbW9kZS4ifV0sInJpc2tzIjpbIkRhcnQgYW5kIEMjIGhhdmUgbm8gcGFyc2VyIGluIHRoZSBlZGl0b3JcdTAwMjdzIGV4aXN0aW5nIGxhbmd1YWdlIGJ1bmRsZSwgc28gcmV1c2luZyBleGlzdGluZyB0b29saW5nIGZvciB0aGVtIG1heSBjb3N0IG1vcmUgdGhhbiBmb3IgSmF2YVNjcmlwdC9UeXBlU2NyaXB0IGFuZCBTUUwuIiwiSWYgc3ludGF4IGNoZWNraW5nIGRlcGVuZHMgb24gdG9vbHMgaW5zdGFsbGVkIG9uIHRoZSBtYWNoaW5lIChzdWNoIGFzIHRzYywgZGFydCBhbmFseXplLCBkb3RuZXQgb3Igc3FsZmx1ZmYpLCB0aGUgZmVhdHVyZSBvbmx5IHdvcmtzIHdoZW4gdGhvc2UgdG9vbHMgZXhpc3QgYW5kIG5lZWRzIGEgcHJvamVjdCBjb250ZXh0LiJdLCJ0ZW5zaW9ucyI6W3sicmVxdWlyZW1lbnRzIjpbIlIxIiwiUjMiXSwic2NlbmFyaW8iOiJDb3ZlcmluZyBmb3VyIGxhbmd1YWdlcyBtZWFucyBzaGlwcGluZyBvciBsb2FkaW5nIGZvdXIgcGFyc2Vycywgd2hpbGUgc3RheWluZyBsaWdodCBvbiByZXNvdXJjZXMgbWVhbnMgbG9hZGluZyBhcyBsaXR0bGUgYXMgcG9zc2libGUuIEVhY2ggZXh0cmEgc3VwcG9ydGVkIGxhbmd1YWdlIGNoaXBzIGF3YXkgYXQgaG93IGxpZ2h0d2VpZ2h0IHRoZSBlZGl0b3IgcmVtYWlucy4ifV0sImdsb3NzYXJ5IjpbIlN5bnRheCBjaGVja2luZzogZGV0ZWN0aW5nIGludmFsaWQgY29kZSBzdHJ1Y3R1cmUgKGZvciBleGFtcGxlIGFuIHVubWF0Y2hlZCBicmFjZSBvciBtaXNzaW5nIHNlbWljb2xvbikgYW5kIG1hcmtpbmcgaXQgaW4gdGhlIGVkaXRvci4iLCJMYW5ndWFnZSBzZXJ2ZXI6IGFuIGV4dGVybmFsIHByb2Nlc3MgdGhhdCBwcm92aWRlcyBkZWVwIGxhbmd1YWdlIGZlYXR1cmVzIHN1Y2ggYXMgdHlwZSBjaGVja2luZyBhbmQgY29tcGxldGlvbjsgZXhjbHVkZWQgYnkgdGhlIGVkaXRvclx1MDAyN3MgcmVxdWlyZW1lbnRzLiJdfQ==-->

## How far it got

- Define: Blocked
- Design: Pending
- Build: Pending
- Challenge: Pending
- Prove: Pending

## What is left

No blocking problem is open.

## What to do next

- Carry on with the AI: `devteam continue` (a new run on the same branch that knows what was asked and what exists).
- Finish it yourself: look at what changed with `git status` and `git diff`, fix what is listed above, then `devteam finish` and `devteam merge`.
- Read the whole story: the proof report and the dashboard in this run's folder.
- Throw it away: `devteam discard <feature>`.

The run's folder: `.devteam/runs/20261227-053646`
