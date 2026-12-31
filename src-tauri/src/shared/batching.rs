//! Split work into batches that each stay under a size budget.

/// Decides where one batch ends and the next begins. It holds only a running size, so the caller
/// keeps one batch in memory at a time.
#[derive(Debug)]
pub struct Packer {
    budget: usize,
    used: usize,
}

impl Packer {
    pub fn new(budget: usize) -> Packer {
        Packer { budget, used: 0 }
    }

    /// Count an item of `size`, in order. `true` when it does not fit beside the items already in
    /// the current batch, so it begins the next one. An item bigger than the budget is alone in its
    /// batch; the caller cuts it.
    pub fn starts_new(&mut self, size: usize) -> bool {
        let new = self.used > 0 && self.used.saturating_add(size) > self.budget;
        self.used = if new {
            size
        } else {
            self.used.saturating_add(size)
        };
        new
    }
}
