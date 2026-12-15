# Verification report

Run `20261215-074555` · pack `tauri-desktop-app` · 6m 26s · no agent worked and nothing was changed

## Ready to ship?

**Not ready: something is still broken.**

| Status | What was checked | Evidence |
| --- | --- | --- |
| Ready | The app compiles | The window was built and the Rust core compiled together into the desktop app, so the two halves fit. |
| Blocked | Automated tests and checks pass | These failed: tauri-web-tests; tauri-rust-tests. |
| Not proven | The tests run the code | No coverage report was produced, so nobody knows how much of the code the tests run. |
| Ready | Nothing was skipped | Every check that applies was run. |

_DevTeam 1.06.303_

## Checks

| Check | What happened | Time |
| --- | --- | --- |
| No secrets in code | Passed | 0.5s |
| No debugging leftovers | Passed | 0.2s |
| Screens ask the core through src/api only | Passed | 0.2s |
| The Rust core does not panic | Passed | 0.2s |
| The window has a content security policy | Passed | 0.2s |
| Permissions are small and specific | Passed | 0.1s |
| No signing keys in the project | Passed | 0.3s |
| One version number everywhere | Passed | 0.4s |
| Window: type check | Passed | 16.5s |
| Core: formatting | Passed | 5.8s |
| Window: tests, with coverage | FAILED | 181.7s |
| Window: build | Passed | 44.5s |
| Core: lints (clippy, warnings are errors) | Passed | 31.7s |
| Core: tests | FAILED | 76.3s |
| Core: the app compiles | Passed | 10s |

### Window: tests, with coverage: failed

```
Failed twice in a row, so this is not a one-off.
…
            Tinkerdeck
          </span>
          <button
            aria-label="Toggle sidebar"
            aria-pressed="false"
            class="_toggle_cc5ae7"
            title="Toggle sidebar (Ctrl+B)"
            type="button"
          >
            <span
              aria-hidden="true"
              class="_toggleIcon_cc5ae7"
            >
              «
            </span>
            <span>
              Sidebar
            </span>
          </button>
          <span
            class="_spacer_cc5ae7"
          />
          <span
            class="_version_cc5ae7"
            title="Tinkerdeck version"
          >
            v3.3.0
          </span>
        </footer>
      </div>
    </div>
  </div>
</body>
 ❯ waitForWrapper node_modules/@testing-library/dom/dist/wait-for.js:163:27
 ❯ node_modules/@testing-library/dom/dist/query-helpers.js:86:33
 ❯ src/App.shortcuts.test.tsx:149:33
    147| 
    148|     fireEvent.keyDown(window, { key: "p", ctrlKey: true });
    149|     const dialog = await screen.findByRole("dialog", { name: "Quick op…
       |                                 ^
    150|     await waitFor(() => expect(within(dialog).getByLabelText("Search f…
    151|     expect(h.ed.open).not.toHaveBeenCalled();

⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[2/3]⎯

 FAIL  src/App.version.test.tsx > the app version > A7: the shipped version is one number: package.json, package-lock.json, Cargo.toml, Cargo.lock and tauri.conf.json all say 2.6.0
AssertionError: expected '3.3.0' to be '2.6.0' // Object.is equality

Expected: "2.6.0"
Received: "3.3.0"

 ❯ src/App.version.test.tsx:15:21
     13|   it("A7: the shipped version is one number: package.json, package-loc…
     14|     const version = (JSON.parse(file("package.json")) as { version: st…
     15|     expect(version).toBe("2.6.0");
       |                     ^
     16| 
     17|     const lock = JSON.parse(file("package-lock.json")) as { version: s…

⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[3/3]⎯
```

### Core: tests: failed

```
Failed twice in a row, so this is not a one-off.
…
running 0 tests

test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s


running 31 tests
test a1_a_page_requested_popup_or_download_is_refused ... ok
test a3_a_title_report_needs_the_exact_hmac ... ok
test a3_a_redirect_chain_leaves_one_entry_at_the_final_address ... ok
test a3_an_app_command_from_a_browser_child_webview_is_refused ... ok
test a3_a_title_without_a_valid_mac_is_ignored ... ok
test a2_forgetting_a_workspace_destroys_its_live_page_and_drops_its_record ... ok
test a3_the_load_time_report_of_the_current_page_is_not_a_new_history_entry ... ok
test a3_a_valid_mac_cannot_move_the_address_bar_to_another_origin ... ok
test a3_an_in_page_navigation_reported_with_a_valid_mac_updates_the_address_and_history ... ok
test a3_the_initial_blank_report_does_not_become_a_history_entry ... ok
test a3_the_navigation_script_has_no_ipc_and_reports_only_through_the_title ... ok
test a5_the_child_webview_builder_feature_is_enabled ... ok
test a5_the_application_version_is_not_bumped ... FAILED
test a5_enabling_unstable_adds_no_new_crate_or_plugin ... ok
test a3_a_load_time_report_after_back_keeps_the_forward_entry ... ok
test a5_the_csp_is_unchanged ... ok
test a5_the_two_capabilities_are_narrowed_not_widened ... ok
test a_browsers_history_list_is_capped ... ok
test a5_updating_the_build_feature_adds_no_capability_file ... ok
test a_new_navigation_after_back_drops_the_forward_entries ... ok
test bounds_must_be_finite_and_are_clamped_to_the_window ... ok
test offload_destroys_the_page_but_keeps_the_address_and_history ... ok
test only_web_addresses_are_accepted ... ok
test over_long_ids_and_addresses_are_refused ... ok
test r7_a2_a_browser_child_webview_is_labelled_and_refused_while_main_still_reaches_commands ... ok
test r7_the_browser_is_a_native_child_webview_built_with_unstable_not_an_iframe ... ok
test sec1_r5_the_injected_reporter_coalesces_a_pushstate_loop_to_one_report_per_frame ... ok
test the_neutral_start_address_is_not_a_history_entry ... ok
test two_workspaces_keep_their_own_pages ... ok
test the_store_evicts_the_least_recently_used_record_but_never_a_live_one ... ok
test sec1_r5_a_tight_alternating_pushstate_loop_does_not_emit_one_event_per_call ... ok

failures:

---- a5_the_application_version_is_not_bumped stdout ----

thread 'a5_the_application_version_is_not_bumped' (38268) panicked at tests\browser.rs:640:5:
Cargo …(truncated)
```

## Browser journeys

**Not run:** you chose not to run them for this run. A real browser was not used on this build.

## Everything was run

The check after the merge ran in full: .devteam/config.json changed, and every part of the app depends on it.

