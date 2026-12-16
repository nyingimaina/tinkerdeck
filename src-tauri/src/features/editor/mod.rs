//! Editor feature adapter (R10, A2): how many open editor documents have unsaved text.
//!
//! Reads the existing store snapshot without changing it, the entries or the files on disk.

use crate::editor::{Entry, Store};

/// How many open editor entries are marked dirty. Entries already moved to the bin are closed
/// and do not block a window close.
pub fn unsaved_open_entries(entries: &[Entry]) -> usize {
    entries
        .iter()
        .filter(|entry| entry.binned_at.is_none() && entry.dirty)
        .count()
}

/// The same count read from the existing `Store::snapshot_entries` snapshot.
pub fn unsaved_open(store: &Store) -> usize {
    unsaved_open_entries(&store.snapshot_entries())
}
