#![cfg(windows)]

//! Starter rules asked for while the one quality gate is taken (R1). In its own test binary, so no
//! other test holds the app-wide gate at the same time.

use tinkerdeck_lib::features::quality::commands::{admit_check, admit_starter};

#[test]
fn r1_a_busy_gate_says_the_starting_rules_come_on_a_later_open() {
    let check = admit_check().expect("the gate is free");

    let busy = admit_starter().err().expect("starter rules wait");
    // `failed` is never marked done, so the next open of the tab asks again.
    assert_eq!(busy.status, "failed");
    assert_eq!(
        busy.message.as_deref(),
        Some(
            "Another check or rule writing is running, so this workspace's starting rules will be \
             written the next time you open this tab."
        )
    );
    assert!(busy.rules.is_empty());

    drop(check);
    let writing = admit_starter().expect("admitted once the gate is free");
    assert!(admit_check().is_err(), "rule writing holds the same gate");
    drop(writing);
}
