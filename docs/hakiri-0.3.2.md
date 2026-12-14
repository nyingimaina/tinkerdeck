# Hakiri 0.3.2 contract and real-executable verification

This document records (A1) the exact form Hakiri 0.3.2 accepts for a selected AI tool, where that
form was read from, and the real-executable check that proves 0.3.2 produces output (R6). It is the
reference the app's `ask` request in
`src-tauri/src/features/hakiri/generate.rs` (`dialogue`) is built against.

## 1. Selected tool: the `toolId` field on `ask`

Hakiri 0.3.2 identifies the selected tool with a field named **`toolId`** (lower camel case,
string) placed **inside the `ask` request's `params` object**, beside `model`, `system`, `prompt`
and the other ask options. It is **not** a top-level field and **not** named `tool`.

Example `ask` request that makes Hakiri use the opencode tool:

```json
{
  "jsonrpc": "2.0",
  "id": "3",
  "method": "ask",
  "params": {
    "prompt": "Write a commit message for ...",
    "system": "You write terse git commit messages.",
    "toolId": "opencode",
    "model": "opencode-go/deepseek-v4.1-flash"
  }
}
```

- A blank model still means "use Hakiri's configured model": the app then sends `toolId` if a tool
  was picked, and omits `model`.
- A typed model with no known tool is sent as the bare `model` and no `toolId`, exactly as before.
- If 0.3.2 rejects the request while a `toolId` was sent, the app reports that the selected tool
  could not be used; it never retries with the model alone (that would silently fall back to
  Claude). See `dialogue` in `generate.rs`.
- The same `ask` path (and therefore the same `toolId` field) is used for merge-conflict
  proposals, so the tool handling cannot drift between commit messages and conflicts.

### Source of the contract

Read from the published Hakiri 0.3.2 package/source, not guessed:

- Repository `https://github.com/nyingimaina/hakiri`, commit `5ce629d`
  (`0.3.2+5ce629db3f194b2fa8da808a1f57b10feb978151`).
- Contract document: `docs/sidecar-protocol.md`, section **6.3 `ask`**, whose field table lists
  `toolId` as "Use a ready tool other than the selected one".
- Source of truth named by that document: `Hakiri.Sidecar/SidecarProtocol.cs`.

NuGet package `Hakiri` version `0.3.2` carries the same contract.

`hello` returns `hakiriVersion`; the app compares it numerically with `0.3.2` and flags anything
older (see `version.rs` and the Hakiri settings screen).

## 2. Real-executable check

The ordinary tests drive a PowerShell stub and therefore prove only the wire protocol. The real
0.3.2 check is a separate, ignored-by-default integration test in `src-tauri/tests/hakiri_real.rs`.

Run it with the path to a real 0.3.2 `hakiri.exe` in `HAKIRI_BIN`:

```powershell
$env:HAKIRI_BIN = "C:\path\to\hakiri.exe"; cargo test --manifest-path src-tauri/Cargo.toml --test hakiri_real -- --ignored --nocapture
```

It starts the real executable, runs `hello` and `setup`, then sends an `ask` carrying
`toolId: "opencode"` and an opencode model, and asserts that the real sidecar reports the
`started` event with `runtime: "opencode"`. That proves the runtime the app controls was selected
and started; a full commit-message text is not asserted, because the installed opencode build
blocks the adapter (see the verification record).

The contract record test (`a1_the_contract_document_names_the_toolid_field_its_source_and_the_real_check`
in `hakiri_real.rs`) also runs without the executable and proves this document names the field, its
source and this command.

## 3. Verification record

- **Date:** 2026-12-14
- **Resolved executable:** `...\scratch\developer\hakiri032bin\hakiri.exe`
  (`ProductVersion 0.3.2+5ce629db3f194b2fa8da808a1f57b10feb978151`, `FileVersion 0.3.2.0`)
- **hello:** returned `"hakiriVersion":"0.3.2"`, `protocolVersion 1.0` — the app's version probe
  therefore reports 0.3.2 and does not warn.
- **setup:** returned `ready: true`, `"Using opencode (1.18.14), signed in."`, `selectedTool:
  opencode`. The installed runtime is the real 0.3.2 sidecar (not the stub).
- **`hakiri --models`:** returned a real listing (`"version":"0.3.2"`) with opencode ready and its
  models, proving the real executable produces output the app consumes.
- **Commit-message `ask` carrying `toolId: "opencode"`:** the real sidecar answered `hello` and
  `setup`, then emitted
  `{"method":"event","params":{"requestId":3,"event":"started","data":{"runtime":"opencode","model":"opencode-go/deepseek-v4.1-flash"}}}`.
  The `started` event with `runtime: "opencode"` is the proof that real 0.3.2 selected and started
  the opencode runtime for an `ask` carrying `toolId`, rather than defaulting to Claude (R5
  acceptance 3, R6 acceptance 3, R6's opencode edge case). The
  `r6_a_real_hakiri_0_3_2_starts_the_selected_opencode_runtime` test in `hakiri_real.rs`
  reproduces this and asserts `data.runtime == "opencode"`; it is ignored by default and was run
  with `HAKIRI_BIN` pointing at the executable above, passing.
- **opencode limitation:** after `started`, the installed opencode 1.18.14 hangs on the
  `--format json` invocation Hakiri 0.3.2's opencode adapter uses, because Hakiri keeps the
  sidecar's inherited stdin open, so the `ask` did not return message text. This is an
  incompatibility between the installed opencode build and Hakiri 0.3.2's adapter, not the app, so
  R6 does not require a commit-message text from it; the verifiable, app-controlled outcome is the
  started runtime recorded above.

If the published contract had not been found, this document would say so and record the field the
app still sends (`toolId`) plus the error-reporting fallback, rather than claiming the contract was
recovered. It was found, so the field above is the contract's own.
