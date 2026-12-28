//! The real Windows process source for the resource monitor (A1, R6).
//!
//! It only uses the two `windows-sys` feature flags enabled for this feature: a ToolHelp process
//! snapshot for the parent map, `GetProcessTimes` for CPU time and `GetProcessMemoryInfo` for the
//! working set. No process handle is kept open and no crate is added.

use super::{ProcessCounters, ProcessRow, ProcessSource};
use windows_sys::Win32::Foundation::{CloseHandle, FILETIME, INVALID_HANDLE_VALUE};
use windows_sys::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
};
use windows_sys::Win32::System::ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS};
use windows_sys::Win32::System::Threading::{
    GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_VM_READ,
};

pub struct WindowsProcessSource;

impl ProcessSource for WindowsProcessSource {
    fn processes(&self) -> Result<Vec<ProcessRow>, String> {
        // SAFETY: the snapshot handle is checked and closed before returning; the entry struct is
        // sized once before Process32FirstW/Process32NextW fill it.
        unsafe {
            let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snapshot == INVALID_HANDLE_VALUE {
                return Err("Could not take a process snapshot.".into());
            }
            let mut entry: PROCESSENTRY32W = std::mem::zeroed();
            entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
            let mut rows = Vec::new();
            let mut has_entry = Process32FirstW(snapshot, &mut entry);
            while has_entry != 0 {
                rows.push(ProcessRow {
                    pid: entry.th32ProcessID,
                    parent_pid: entry.th32ParentProcessID,
                });
                has_entry = Process32NextW(snapshot, &mut entry);
            }
            let _ = CloseHandle(snapshot);
            Ok(rows)
        }
    }

    fn counters(&self, pid: u32) -> Result<Option<ProcessCounters>, String> {
        if pid == 0 {
            return Ok(None);
        }
        // SAFETY: the opened handle is checked and closed on every path; the out structs are zeroed
        // and given their exact size before the calls fill them.
        unsafe {
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_VM_READ, 0, pid);
            if handle.is_null() {
                // The process exited between the snapshot and this call, or is not readable.
                return Ok(None);
            }
            let mut creation = empty_filetime();
            let mut exit = empty_filetime();
            let mut kernel = empty_filetime();
            let mut user = empty_filetime();
            let times_ok =
                GetProcessTimes(handle, &mut creation, &mut exit, &mut kernel, &mut user);
            let mut memory: PROCESS_MEMORY_COUNTERS = std::mem::zeroed();
            memory.cb = std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32;
            let memory_ok = GetProcessMemoryInfo(handle, &mut memory, memory.cb);
            let _ = CloseHandle(handle);
            if times_ok == 0 || memory_ok == 0 {
                return Err(format!("Could not read resource usage for process {pid}."));
            }
            Ok(Some(ProcessCounters {
                cpu_time_100ns: filetime_u64(user) + filetime_u64(kernel),
                working_set_bytes: memory.WorkingSetSize as u64,
            }))
        }
    }

    fn processors(&self) -> u32 {
        std::thread::available_parallelism()
            .map(|count| count.get() as u32)
            .unwrap_or(1)
            .max(1)
    }
}

fn empty_filetime() -> FILETIME {
    FILETIME {
        dwLowDateTime: 0,
        dwHighDateTime: 0,
    }
}

fn filetime_u64(time: FILETIME) -> u64 {
    ((time.dwHighDateTime as u64) << 32) | time.dwLowDateTime as u64
}
