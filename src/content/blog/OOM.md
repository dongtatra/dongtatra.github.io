---
title: 'Out of Memory: How Linux Decides What to Kill'
description: 'Overcommit and why malloc() rarely fails, the page allocator slow path, when the OOM killer runs and when it does not, how the victim is scored, oom_score and oom_score_adj, reading an OOM report line by line, memory cgroups with memory.max, memory.high and memory.oom.group, userspace OOM daemons, and OOM policy for embedded systems. Every behaviour measured on Linux 7.0.'
pubDate: 'December 10 2022'
updatedDate: 'December 22 2026'
heroImage: '../../assets/hero/oom.jpg'
category: 'Embedded Linux'
---

Linux runs out of memory in a way that surprises most programmers. `malloc()` succeeds, the program runs, and some time later a process is killed, often not the one that was allocating. To understand why, you need three pieces: **overcommit**, which decides whether a request for memory is accepted; the **page allocator**, which tries to find real pages when the memory is first used; and the **OOM killer**, which runs only when the allocator has given up.

Much of what is written about the OOM killer describes Linux 2.4 or 2.6. That version scored processes by their CPU time and divided root's score by four. That code was replaced in 2.6.36 (2010). This post follows the current code, from the Linux 7.4-rc source (December 2026). I measured every behaviour on Linux 7.0: on a laptop inside memory cgroups, and in a QEMU virtual machine with 264 MiB of RAM and no swap, where a real system-wide OOM is harmless. [1]

---

### Overcommit: Why malloc() Rarely Fails

---

`malloc()` asks the kernel for *address space* with `mmap()` or `brk()`. The kernel creates the mapping, but it does not allocate any physical page. A page is allocated only when the program first touches it, in the page fault handler. A mapping that is never touched never uses RAM.

So the kernel must decide whether to accept a mapping without knowing whether it will ever be used. `vm.overcommit_memory` selects the policy, checked in `__vm_enough_memory()`: [1]

| Mode | Name | Rule |
|---|---|---|
| 0 | Heuristic (default) | Refuse a single request that is larger than all RAM plus all swap. Accept everything else |
| 1 | Always | Accept every request |
| 2 | Strict | Refuse when the total committed memory would exceed `CommitLimit` |

The heuristic in mode 0 checks **each request alone**. I measured it on a laptop with 6.6 GiB of RAM and 4 GiB of swap:

```text
10 GiB: ok, not touched
11 GiB: ENOMEM
16382 mappings of 8 GiB = 131056 GiB reserved
```

One mapping of 11 GiB is refused, with `__vm_enough_memory: ... not enough memory for the allocation` in the kernel log. But 16,382 mappings of 8 GiB are all accepted: 128 TiB, the entire 47-bit user address space. In mode 0, `malloc()` returns `NULL` only for an absurd single size. On the same idle desktop, `/proc/meminfo` showed `Committed_AS: 23058876 kB` against `CommitLimit: 7649488 kB`: programs had reserved three times more memory than strict mode would allow.

In mode 2, `CommitLimit` is swap plus `vm.overcommit_ratio` percent of RAM (50% by default), or swap plus `vm.overcommit_kbytes`. Every private writable mapping counts against it, touched or not. In the VM without swap:

```text
CommitLimit:      135112 kB
C: 112 MiB
C: malloc failed at 124 MiB
```

The program got a clean `NULL` from `malloc()` and no process was killed. But it failed at 124 MiB with 220 MiB available, because without swap the default ratio makes **half of the RAM unusable** for private memory. If you use mode 2 on a device without swap, raise `overcommit_ratio` or set `overcommit_kbytes`.

One trap when you write a test like this: a program that only does `p = malloc(n); memset(p, 1, n);` and never reads the memory may use no RAM at all. gcc `-O2` removed that `memset` from my first test program, because nothing reads the memory. Touch the memory through a `volatile` pointer, one byte per page.

---

### When the Kernel Runs Out of Pages

---

![The two paths into the OOM killer](../../assets/img/linux/oom-path.svg)

A page fault on new anonymous memory calls the page allocator. The **fast path** takes a free page if the zone stays above its *low watermark*. If not, the **slow path** in `__alloc_pages_slowpath()` tries, in order: [1]

1. Wake `kswapd`, the background reclaim thread, and retry with lower watermarks.
2. **Compaction**, which moves pages to build contiguous blocks, for allocations of order > 0.
3. **Direct reclaim**: the allocating task itself frees page cache, writes dirty pages, and swaps out anonymous memory if there is swap.
4. Retry while reclaim makes progress, up to `MAX_RECLAIM_RETRIES` (16) rounds without progress.
5. Only then, `__alloc_pages_may_oom()`.

`__alloc_pages_may_oom()` takes the global `oom_lock`. If another task already holds it, this task waits briefly and retries, because a kill is probably freeing memory. It tries the allocation once more at the high watermark, then **declines to kill** in several cases:

| Case | Why |
|---|---|
| Order > 3 (`PAGE_ALLOC_COSTLY_ORDER`) | Killing a process frees memory but does not create contiguous blocks |
| `__GFP_RETRY_MAYFAIL` or `__GFP_THISNODE` | The caller can handle the failure, or needs one node only |
| The allocation may only use the DMA zones | A kill would not free the right memory |
| The task is dumping core | A core dump can use up the reserves |

In those cases the allocation simply fails. For large contiguous allocations, the usual result is a **`page allocation failure: order:N`** warning with a stack trace, and the driver's `-ENOMEM`. On embedded systems this is often the real problem: there is plenty of free memory, but it is fragmented. The OOM report shows the fragmentation (see below).

---

### out_of_memory()

---

`out_of_memory()` still tries to avoid killing: [1]

1. **OOM notifiers.** Drivers such as virtio-balloon can return memory. If they free something, no kill.
2. **The current task is already dying** (it has a pending `SIGKILL` or is exiting): it gets access to the memory reserves so that it can exit, and nothing else is killed.
3. **An allocation without `__GFP_FS`**, typically from filesystem code, never triggers a system-wide kill. It returns and the allocation fails or retries.
4. **`vm.panic_on_oom`.** With 1, the kernel panics on a system-wide OOM, but not on one limited by a cpuset, a memory policy or a memory cgroup. With 2, it panics on every OOM.
5. **`vm.oom_kill_allocating_task`.** If set, the allocating task is killed without a scan.
6. Otherwise **`select_bad_process()`** scores every eligible process and `oom_kill_process()` sends `SIGKILL` to the highest.

If no process can be killed, the kernel panics with `System is deadlocked on memory`.

After the kill, the victim normally exits and frees its memory. A victim can get stuck, for example waiting for a lock held by a task that is itself waiting for memory. For that case, the **OOM reaper** thread unmaps the victim's anonymous memory without waiting for it to exit. In current kernels it waits 2 seconds (`OOM_REAPER_DELAY`) before reaping. Only then does `oom_reaper: reaped process ...` appear in the log. In my tests every victim exited quickly, and the line never appeared.

---

### How the Victim Is Chosen

---

The score is computed by `oom_badness()`: [1]

```c
points = get_mm_rss_sum(p->mm) + get_mm_counter_sum(p->mm, MM_SWAPENTS) +
	mm_pgtables_bytes(p->mm) / PAGE_SIZE;

adj *= totalpages / OOM_SCORE_ADJ_MAX;	/* OOM_SCORE_ADJ_MAX is 1000 */
points += adj;
```

The score is simply **the memory the process owns**: resident pages (anonymous, file and shared memory), swapped-out pages and page tables, all in pages. CPU time, age, nice value and root privileges play no part. `totalpages` is RAM plus swap, so each unit of `oom_score_adj` is worth one thousandth of the machine.

These processes are never chosen:

- kernel threads and `init`;
- processes with `oom_score_adj` set to −1000;
- processes already reaped (`MMF_OOM_SKIP`);
- a parent in the middle of a `vfork()`.

In a memory cgroup OOM, only the processes of that cgroup are candidates.

**`oom_score_adj`** ranges from −1000 to 1000. A process can raise its own value. Lowering it below the minimum that a privileged process set requires `CAP_SYS_RESOURCE`. The legacy `oom_adj` file still exists and maps onto it.

**`/proc/<pid>/oom_score`** shows the same score scaled into the range 0 to 2000, in `proc_oom_score()`:

```c
points = (OOM_SCORE_ADJ_MAX +
	  badness * OOM_SCORE_ADJ_MAX / (long)totalpages) * 2 / 3;
```

I checked the formula against the running kernel: a process with 1 GiB resident shows 862, 1062 and 1396 at `oom_score_adj` 200, 500 and 1000, exactly as computed. A process with almost no memory and `oom_score_adj` 0 shows 666, not 0.

---

#### A Real Selection

---

In the VM, process A holds 90 MiB with `oom_score_adj` 0, process B holds 40 MiB with `oom_score_adj` 500, and process C allocates until memory runs out:

![Badness of three processes in a VM with 264 MiB of RAM](../../assets/img/linux/oom-victim.svg)

```text
Out of memory: Killed process 89 (vmhog) total-vm:42132kB, anon-rss:41012kB, ... oom_score_adj:500
Out of memory: Killed process 99 (vmhog) total-vm:132596kB, anon-rss:130216kB, ... oom_score_adj:0
C exited with 137
```

The first victim is **B, the smallest process**, because of its adjustment. C was causing the shortage, but it keeps running and allocates another 40 MiB. When memory runs out again, C is the largest and is killed, with exit status 137: 128 + 9, `SIGKILL`. A survives.

---

### Reading an OOM Report

---

The report from the first kill in the VM, shortened. Each part answers a different question:

```text
vmhog invoked oom-killer: gfp_mask=0x140dca(GFP_HIGHUSER_MOVABLE|__GFP_ZERO|__GFP_COMP), order=0, oom_score_adj=0
```

**Who asked, and for what.** This line names the task that was allocating, not the victim. `GFP_HIGHUSER_MOVABLE` with order 0 is a normal page fault on user memory. `GFP_KERNEL` would be a kernel allocation. An order above 0 means contiguous pages.

```text
Mem-Info:
active_anon:56235 inactive_anon:0 ...
active_file:0 inactive_file:0 ...
slab_reclaimable:359 slab_unreclaimable:3888
free:638 free_pcp:3686 free_cma:0
```

**Where the memory is**, in pages. Here almost everything is anonymous memory, there is no page cache left to drop (`*_file:0`), and there is no swap. That explains why reclaim failed. If `slab_unreclaimable` is large, suspect a kernel memory leak, not a user process.

```text
Node 0 DMA32 free:1520kB boost:0kB min:1908kB low:2384kB high:2860kB ... managed:254864kB
Node 0 DMA32: 1*4kB (U) 2*8kB (ME) 3*16kB (UME) 1*32kB (E) 2*64kB (ME) 0*128kB 1*256kB (U) ... = 1508kB
```

**Each zone against its watermarks.** Free memory (1520 kB) is below `min` (1908 kB), so ordinary allocations must not take more. The second line is the buddy allocator's free lists by block size, with the migrate types of the blocks: U unmovable, M movable, E reclaimable, H high-atomic reserve. When an order-3 allocation fails while plenty of 4 kB blocks are free, this line shows the fragmentation.

```text
Node 0 active_anon:224940kB ... all_unreclaimable? no
```

In the second report, a few milliseconds later, `all_unreclaimable?` says **yes**: kswapd has failed 16 times in a row on this node.

```text
[  pid  ]   uid  tgid total_vm      rss rss_anon rss_file rss_shmem pgtables_bytes swapents oom_score_adj name
[     88]     0    88    23383    23220    23052        1       167   229376        0             0 vmhog
[     89]     0    89    10533    10421    10253        1       167   122880        0           500 vmhog
[     99]     0    99    22612    22377    22209        1       167   221184        0             0 vmhog
```

**The candidates**, in pages, with the values used in the score: `rss`, `swapents`, `pgtables_bytes` and `oom_score_adj`. This table is enabled by `vm.oom_dump_tasks`, on by default. With these columns you can recompute the choice by hand.

```text
oom-kill:constraint=CONSTRAINT_NONE,nodemask=(null),cpuset=/,mems_allowed=0,global_oom,task_memcg=/,task=vmhog,pid=89,uid=0
Out of memory: Killed process 89 (vmhog) total-vm:42132kB, anon-rss:41012kB, file-rss:4kB, shmem-rss:668kB, UID:0 pgtables:120kB oom_score_adj:500
```

**The decision.** `CONSTRAINT_NONE` and `global_oom` mean that the whole system was out of memory. In a memory cgroup OOM, this line says `CONSTRAINT_MEMCG` with the path in `oom_memcg=`, and the last line starts with `Memory cgroup out of memory`. The memory cgroup report on the laptop also printed the cgroup's limit and usage at the top:

```text
memory: usage 262144kB, limit 262144kB, failcnt 20
swap: usage 0kB, limit 0kB, failcnt 0
Memory cgroup stats for /user.slice/user-1000.slice/user@1000.service/app.slice/oomdemo.service:
```

---

### Memory Cgroups

---

On a modern distribution, every service and container runs in its own cgroup. Most OOM kills in practice are cgroup OOM kills, not global ones. The cgroup v2 interface has three limits that behave very differently:

| File | Effect when exceeded |
|---|---|
| `memory.max` | Reclaim inside the cgroup, then an OOM kill limited to the cgroup |
| `memory.high` | Reclaim and **throttling**. Never an OOM kill |
| `memory.low`, `memory.min` | Protection: reclaim takes memory from other cgroups first |

I measured `memory.high` with a program that touches 256 MiB, run as a systemd unit with `MemoryHigh=128M` and no swap. Without the limit it finished in **0.13 s**. With the limit, it was still running after **4 minutes**, at 164 MiB:

```text
high 2709
oom 0
oom_kill 0
some avg10=83.90 avg60=84.71 avg300=45.50 total=189185454
full avg10=83.90 avg60=84.71 avg300=45.50 total=189185454
```

The kernel slowed the program down instead of killing it, and the program spent 84% of its time stalled on memory (the PSI `full` line). This is what the documentation promises: going over `memory.high` never invokes the OOM killer. It is useful when *something else* decides what to do, but on its own it can turn a memory leak into a service that hangs instead of restarting.

**`memory.oom.group`** decides whether an OOM kills one process or the whole cgroup. I ran a shell with an idle `sleep` and a process that exceeds `memory.max`:

| `memory.oom.group` | Killed | Left |
|---|---|---|
| 0 | The process that used the memory | `sh` and `sleep` keep running |
| 1 | All three, after the log line `Tasks in ... are going to be killed due to memory.oom.group set` | Nothing |

For a service whose processes depend on each other, such as a database with worker processes, killing one of them leaves the service broken but running. The group kill is usually better, followed by a restart. systemd sets the flag for `OOMPolicy=kill`.

`memory.events` counts every event: `max`, `oom` and `oom_kill` for the cgroup, and `oom_group_kill`. It is the first thing to check when a container exits with code 137.

---

### Userspace OOM Daemons

---

The kernel OOM killer acts late. Before memory is completely exhausted, a system can spend minutes reclaiming and re-reading the same pages from disk (*thrashing*), as unresponsive as if it had crashed. **Pressure Stall Information** (PSI, `/proc/pressure/memory` and `memory.pressure` per cgroup) measures exactly that: the share of time that tasks wait for memory.

Userspace daemons act on PSI before the kernel would:

- **systemd-oomd** kills a whole cgroup when its pressure stays above a limit. On Ubuntu 24.04 the defaults are 60% for 20 s, and 50% for user sessions.
- **earlyoom** acts on the amount of free memory and swap.
- **lmkd** does the same job on Android.

These daemons follow their own rules, which are not always what you expect. During my `memory.high` test, `oomctl` showed my user session at 83% pressure for minutes, above its 50% limit, and **systemd-oomd did not kill anything**. Test your configuration under a real load before you rely on it.

---

### OOM Policy for Embedded Systems

---

Embedded Linux devices usually have no swap, little RAM and nobody watching the console. The defaults are designed for servers and desktops. Choose the behaviour deliberately:

| Decision | Options |
|---|---|
| Fail early or kill late? | `overcommit_memory=2` makes allocations fail cleanly. Without swap, raise `overcommit_ratio` or set `overcommit_kbytes`, or half the RAM is wasted |
| What must never die? | `oom_score_adj=-1000` for the watchdog daemon and the process that keeps the device reachable. Never for something that can leak memory, because the kernel then has to kill everything else |
| What should die first? | Positive `oom_score_adj` for restartable, non-critical processes such as a web UI |
| Kill or reboot? | `vm.panic_on_oom=1` with `kernel.panic=5` reboots in 5 seconds instead of continuing in an unknown state. Add a hardware watchdog for hangs that never reach the OOM killer |
| Limit each service | Run services in cgroups with `memory.max`, so that one leak kills one service, not a random process |
| Get more memory | `zram`: compressed swap in RAM, typically 2:1 to 3:1 for anonymous memory |
| Keep atomic allocations working | Increase `vm.min_free_kbytes` if network or Wi-Fi drivers log `page allocation failure` in interrupt context |

In the VM, `panic_on_oom=1` ended the test with:

```text
vmhog invoked oom-killer: gfp_mask=0x140dca(GFP_HIGHUSER_MOVABLE|__GFP_ZERO|__GFP_COMP), order=0, oom_score_adj=0
Kernel panic - not syncing: Out of memory: system-wide panic_on_oom is enabled
```

Save the log before the reboot if you can, with `pstore` or `ramoops`. Otherwise the only evidence of the OOM disappears with the reboot.

---

### Debugging Checklist

---

| Question | Where to look |
|---|---|
| Was a process OOM-killed? | `dmesg` or `journalctl -k`: `Killed process`. Exit status 137 |
| Global or cgroup OOM? | `constraint=` in the `oom-kill:` line. `memory.events` of the cgroup |
| What was the memory used for? | The `Mem-Info` block: anonymous, file, slab, shmem |
| Why was that process chosen? | The task table, and `/proc/<pid>/oom_score` before the event |
| Was it fragmentation, not exhaustion? | `page allocation failure: order:N`, the buddy lines, `/proc/buddyinfo` |
| Is the system thrashing without an OOM? | `/proc/pressure/memory`, `vmstat 1` (`si`, `so`, `bi`) |
| Is the kernel leaking? | `slab_unreclaimable` growing, `slabtop`, `/proc/meminfo` `SUnreclaim` |
| Is overcommit refusing allocations? | `__vm_enough_memory` in the kernel log, `Committed_AS` against `CommitLimit` |

---

### Summary

---

1. `malloc()` reserves address space, and pages are allocated on first touch. With the default heuristic, only absurd single requests fail.
2. The allocator wakes kswapd, compacts, reclaims and retries before it considers an OOM kill. Large contiguous allocations fail instead of killing.
3. The victim is the process that owns the most memory (RSS, swap and page tables) after `oom_score_adj`. CPU time, age and root privileges play no part.
4. `oom_score_adj` can make a small process the victim, as the VM test showed.
5. The OOM report tells you who allocated, where the memory went, the zone watermarks, every candidate's score and the constraint.
6. In cgroups, `memory.max` kills, `memory.high` only throttles, and `memory.oom.group` kills the whole group.
7. PSI and userspace daemons can act before the system thrashes, but test them.
8. On embedded devices, choose fail early, kill, or reboot deliberately, and limit each service with a cgroup.

---

### References

---

[1] Linux source, 7.4-rc (December 2026): `mm/oom_kill.c` (`out_of_memory`, `oom_badness`, `check_panic_on_oom`, `queue_oom_reaper`), `mm/page_alloc.c` (`__alloc_pages_slowpath`, `__alloc_pages_may_oom`), `mm/util.c` (`__vm_enough_memory`), `mm/show_mem.c`, `mm/internal.h`, `include/linux/mmzone.h`, `fs/proc/base.c` (`proc_oom_score`, `__set_oom_adj`). https://git.kernel.org/pub/scm/linux/kernel/git/torvalds/linux.git \
[2] Linux kernel documentation, "Overcommit Accounting". https://docs.kernel.org/mm/overcommit-accounting.html \
[3] Linux kernel documentation, "Control Group v2", section "Memory". https://docs.kernel.org/admin-guide/cgroup-v2.html \
[4] Linux kernel documentation, "PSI - Pressure Stall Information". https://docs.kernel.org/accounting/psi.html \
[5] Linux kernel documentation, "Documentation for /proc/sys/vm/". https://docs.kernel.org/admin-guide/sysctl/vm.html \
[6] `systemd-oomd.service(8)`, `oomd.conf(5)`, `systemd.resource-control(5)`. https://www.freedesktop.org/software/systemd/man/ \
[7] M. Gorman, *Understanding the Linux Virtual Memory Manager*, Prentice Hall, 2004, chapter 13 "Out Of Memory Management". The Linux 2.4 design, for history.
