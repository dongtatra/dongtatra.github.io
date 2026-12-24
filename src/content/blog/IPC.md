---
title: 'Inter-Process Communication on Linux'
description: 'Pipes, FIFOs, UNIX domain sockets, POSIX and System V message queues, shared memory with memfd and futex, eventfd and signals: how each works in the kernel, its limits and semantics measured on Linux 7.0, round-trip latency and throughput benchmarks, why a wake-up and the CPU mitigations cost more than the copy, descriptor passing, and how to choose one for an embedded system'
pubDate: 'August 17 2022'
updatedDate: 'December 23 2026'
heroImage: '../../assets/hero/ipc.jpg'
category: 'Embedded Linux'
---

### Overview

---

**Inter-process communication (IPC)** is how processes on the same machine exchange data or tell each other that something happened. Every process has its own virtual address space, so one process cannot simply read a variable of another. Either the kernel carries the data from one address space to the other, or both processes ask the kernel to map the same physical pages.

Linux offers many mechanisms, and most real systems use several at once. A typical embedded Linux device has a shell pipeline in a startup script, a daemon that answers requests on a UNIX socket (D-Bus, or `ubus` on OpenWrt), a watchdog that receives signals, and perhaps a video pipeline that shares frame buffers. This post explains how each mechanism works in the kernel, what its limits are, and what it costs. Every number and every behaviour shown was measured on the machine described below, with small C programs that you can download and run.

The main results:

* For a small message, **the copy is not the cost**. Every mechanism that puts the receiver to sleep costs 6 to 17 µs per round trip here, and almost all of that is two system calls, two wake-ups and two context switches. Spinning on shared memory costs 0.1 µs.
* On this AMD Zen 3 laptop, the CPU vulnerability mitigations **double or triple** the cost of a system call. The same kernel with `mitigations=off` runs a pipe round trip in 2.1 µs instead of 5.0.
* For bulk data, a pipe or a UNIX socket moves 2 to 7 GB/s. A shared-memory ring moves 18 GB/s when it fits in the cache.

| | Setup |
|---|---|
| Machine | AMD Ryzen 5 5625U (Zen 3, 6 cores, 12 threads, 512 KiB L2 per core), `powersave` governor |
| Kernel | Linux 7.0 (Ubuntu 7.0.0-44), default mitigations: retpolines, Safe RET (SRSO), STIBP, TSA buffer clearing |
| Userspace | glibc 2.39, gcc 13.3, `-O2` |
| Method | Two processes pinned with `sched_setaffinity` to CPUs 2 and 4 (different cores) or both to CPU 2. 20 000 warm-up round trips, then 100 000 timed with `CLOCK_MONOTONIC`. Context switches counted with `getrusage` |
| Programs | [ipclat.c](/code/ipc/ipclat.c) (latency), [ipcbw.c](/code/ipc/ipcbw.c) (throughput), [ipcbase.c](/code/ipc/ipcbase.c) (system call costs), [ipcfacts.c](/code/ipc/ipcfacts.c) (limits and semantics), [mqdemo.c](/code/ipc/mqdemo.c) (message queue and `abort()`) |

---

### The Mechanisms at a Glance

---

<div style="text-align: center;">

![Tree of Linux IPC mechanisms: data transfer as a byte stream (pipe, FIFO, stream socket), pseudoterminal, or messages (System V and POSIX message queues, datagram sockets, cross-memory attach), and shared memory (System V, POSIX, memory mappings)](../../assets/img/linux/ipc.png)

</div>

The mechanisms differ in a few properties that decide which one fits a job:

| Mechanism | Data | Message boundaries | Named by | Lifetime | Works with `poll`/`epoll` |
|---|---|---|---|---|---|
| Pipe | Byte stream, one direction | No | Inherited descriptor | Until both ends are closed | Yes |
| FIFO (named pipe) | Byte stream, one direction | No | Path (`mkfifo`) | File stays; data lives while open | Yes |
| UNIX stream socket | Byte stream, both directions | No | Path, abstract name, or `socketpair` | Until closed | Yes |
| UNIX datagram / seqpacket socket | Messages, both directions | Yes | Path, abstract name, or `socketpair` | Until closed | Yes |
| POSIX message queue | Messages with priority | Yes | Name in `/dev/mqueue` | Until `mq_unlink` and last close | Yes (Linux: `mqd_t` is a descriptor) |
| System V message queue | Messages with a type | Yes | Integer key | Until `IPC_RMID` or reboot | No |
| POSIX shared memory, `memfd` | Shared pages | Your format | Name in `/dev/shm`, or a passed descriptor | Until unlinked and unmapped | The data: no. A notification fd: yes |
| System V shared memory | Shared pages | Your format | Integer key | Until `IPC_RMID` or reboot | No |
| eventfd | A 64-bit counter | No data | Inherited or passed descriptor | Until closed | Yes |
| futex | A 32-bit word in shared memory | No data | Address | The memory | No |
| Signal | A number, plus 1 word for real-time signals | Per signal | Process ID | Delivery | With `signalfd` |

A note on the boundary between user space and the kernel: netlink sockets, `ioctl` on device files and system calls are how a process talks to the **kernel**, not to another process. They appear in the same discussions because daemons use them alongside IPC (a Wi-Fi daemon talks nl80211 to the kernel and D-Bus or ubus to other processes), but they are a different subject.

---

### Where the Bytes Go

---

All the mechanisms fall into two groups:

<div style="text-align: center;">

![Two data paths. With a pipe, socket or message queue, write copies the data from process A into a kernel buffer and read copies it out to process B. With shared memory, both processes map the same page frames.](../../assets/img/linux/ipc-datapath.svg)

</div>

* **Copy through the kernel.** Pipes, sockets and message queues. `write()` copies the data from the sender's buffer into a kernel buffer (`copy_from_user`), and `read()` copies it out into the receiver's buffer (`copy_to_user`). The kernel enforces order, message boundaries, flow control and permissions, and it wakes the receiver.
* **Shared pages.** Shared memory. Both processes map the same physical pages into their address spaces. Data is written in place and the kernel is not involved, except to put a process to sleep and wake it again, with a futex or an eventfd. Order, locking and flow control are the program's job.

Shared memory looks like the obvious winner, but it removes only the copies. As the measurements below show, for small messages the copies are cheap and the wake-up is expensive. Shared memory pays off for large data (frames, buffers, tables) and when the reader can poll instead of sleeping.

---

### What a Round Trip Costs

---

The latency test sends a 64-byte message from process A to process B, which answers with 64 bytes. A then sends the next one. This is the pattern of a request and its reply:

<div style="text-align: center;">

![Horizontal bar chart of median round-trip time for a 64-byte message between two processes. Spinning on shared memory takes 0.1 microseconds; every mechanism that sleeps takes 6 to 17 microseconds.](../../assets/img/linux/ipc-latency.svg)

</div>

The full results (`./ipclat <mechanism> 100000 2 4`, and `2 2` for the same core), in microseconds:

| Mechanism | Different cores, p50 | p99 | Same core, p50 | p99 | Context switches per round trip |
|---|---|---|---|---|---|
| Shared memory, spinning | 0.10 | 0.13 | - | - | 0 |
| futex on shared memory | 8.7 | 11.6 | 6.1 | 7.6 | 2 |
| eventfd | 8.3 | 23.2 | 6.6 | 9.5 | 2 |
| POSIX message queue | 8.0 | 12.1 | 7.6 | 10.3 | 2 |
| Pipe (one per direction) | 8.9 | 11.0 | 6.9 | 7.7 | 2 |
| System V message queue | 8.6 | 12.9 | 7.8 | 10.3 | 2 |
| Real-time signal (`sigqueue`, `sigwaitinfo`) | 9.6 | 14.1 | 8.3 | 10.6 | 2 |
| UNIX stream socket | 8.6 | 12.3 | 13.3 | 17.4 | 2 / **3.9** |
| UNIX datagram socket | 11.3 | 14.5 | 9.8 | 12.1 | 2 |
| UNIX seqpacket socket | 11.1 | 16.8 | 9.5 | 11.7 | 2 |
| UDP over loopback | 13.8 | 21.0 | 13.1 | 18.8 | 2 |
| TCP over loopback (`TCP_NODELAY`) | 16.8 | 25.5 | 16.3 | 19.6 | 2 |

What the numbers say:

1. **Everything that sleeps costs about the same.** A futex, which moves no data at all, is as slow as a pipe or a POSIX message queue that copies 64 bytes twice. The cost is in the round trip through the scheduler: each side makes a system call that blocks, the kernel switches to another task (or idles), and the wake-up from the other side brings it back. That is 2 context switches per round trip in every row.
2. **The network stack is not free.** TCP over loopback goes through the whole TCP/IP stack (headers, checksums offloaded but still set up, ACKs, the loopback device and the softirq). It costs twice as much as a UNIX socket. For local IPC, use `AF_UNIX`.
3. **Same core is not always faster.** On one core there is no inter-processor interrupt and no idle exit, so most mechanisms gain 1 to 2.5 µs. The UNIX stream socket loses: it makes 3.9 context switches per round trip instead of 2. The woken reader preempts the writer before the writer's `write()` has returned, so the scheduler switches back and forth twice.
4. **Spinning is 80 times faster, and only works on two cores.** With both processes on one core, a spinner keeps the CPU until the scheduler preempts it, and its partner cannot run in the meantime. My first attempt at that test did not finish.
5. **The tail matters.** The p99 of eventfd across cores is 23 µs, three times its median. The maximum of every test is in milliseconds, from other work on the machine and from frequency changes. For hard real-time IPC, measure the tail on the target, with the target's load.

---

#### Where 7 µs goes

---

To find what costs what, [ipcbase.c](/code/ipc/ipcbase.c) measures operations that need no wake-up, in a single thread. A null system call (`getppid`) costs **322 ns** on this machine. A pipe `write` + `read` of 64 bytes costs 1068 ns, an eventfd `write` + `read` 889 ns and a UNIX stream socket `write` + `read` 2092 ns. A round trip has two such pairs, so roughly 2 µs of the 7 µs are system calls and copying. The rest is the scheduler: blocking, waking and switching.

322 ns for a system call is high for a 4 GHz CPU. This laptop runs the full set of mitigations for Zen 3: retpolines, **Safe RET** against Speculative Return Stack Overflow (SRSO), STIBP, and CPU buffer clearing against TSA on every return to user space. To measure their share, I booted the same kernel in a KVM guest twice, once with default settings and once with `mitigations=off`:

<div style="text-align: center;">

![Two bar charts comparing default mitigations with mitigations=off in the same KVM guest. Null system call 158 versus 53 ns; pipe write and read 705 versus 253 ns; round trip on one vCPU: pipe 5.0 versus 2.1 microseconds.](../../assets/img/linux/ipc-mitigations.svg)

</div>

Without mitigations, every kernel entry is three times cheaper, and a pipe round trip on one CPU drops from 5.0 to 2.1 µs. (The guest gets no TSA microcode, so its default is already cheaper than the host's.) This is not advice to turn mitigations off. It explains why IPC latency figures differ so much between machines and kernel versions, and why the only numbers that count are those measured on your own hardware, with your own kernel command line. An ARM Cortex-A device has different mitigations and a much cheaper system call, but often a slower wake-up.

The practical consequence: **reduce the number of round trips before you optimize the mechanism.** Batch requests, send one message with ten items instead of ten messages, and do not ask a daemon for each value separately.

---

### Bulk Throughput

---

The throughput test moves 4 GiB from one process to the other, in 4 KiB or 64 KiB writes ([ipcbw.c](/code/ipc/ipcbw.c)). The shared-memory ring has 16 slots, uses acquire/release atomics for its two indexes, spins instead of sleeping, and copies each chunk in and out with `memcpy`: two copies, like a pipe, but no system calls.

<div style="text-align: center;">

![Horizontal bar chart of bulk throughput. Shared-memory ring 18.1 GB/s with 4 KiB chunks and 5.3 with 64 KiB. Pipe 5.8 and 2.6. UNIX stream socket 1.9 and 5.3. TCP loopback 1.6 and 3.8. POSIX message queue 4.4 with 8 KiB messages.](../../assets/img/linux/ipc-throughput.svg)

</div>

| Mechanism | 4 KiB writes | 64 KiB writes |
|---|---|---|
| Shared-memory ring | 17.5 to 18.1 GB/s | 5.1 to 6.0 GB/s |
| Pipe, default 64 KiB | 5.6 to 6.0 | 2.5 to 3.2 |
| Pipe, `F_SETPIPE_SZ` 1 MiB | 5.6 | 3.9 |
| UNIX stream socket | 1.8 to 1.9 | 4.9 to 7.4 |
| TCP over loopback | 1.4 to 2.2 | 3.4 to 4.2 |
| POSIX message queue, 8 KiB messages | 3.8 to 4.5 | - |

Three effects explain the table:

* **The cache decides the shared-memory result.** With 4 KiB slots the ring is 64 KiB, fits in the 512 KiB L2 cache, and the data moves between the two cores' caches at 18 GB/s. With 64 KiB slots the ring is 1 MiB, does not fit, and the speed falls to the level of a pipe.
* **Pipes like small writes.** A pipe is a ring of 16 page-sized buffers. A 64 KiB write fills the whole pipe, so the writer sleeps until the reader has emptied it, and the two take turns instead of working in parallel. A 1 MiB pipe helps.
* **Sockets like large writes.** Each socket write allocates an `sk_buff` and charges it to the socket's send buffer. With 4 KiB writes that overhead dominates.

Measure with your own message size. The ranking changes with it.

---

### Pipes and FIFOs

---

`pipe()` returns two descriptors: one to write into, one to read from. It is the oldest IPC mechanism in Unix and it is still everywhere: every shell pipeline, the stdout of a process read by its parent, GNU make's job server, and the "self-pipe" used to wake an event loop. The old version of this post said pipes are "not used in the industry". That was wrong.

How a pipe behaves, measured with [ipcfacts.c](/code/ipc/ipcfacts.c):

```text
pipe capacity (F_GETPIPE_SZ): 65536, PIPE_BUF: 4096
pipe: 2 writes of 10, read(100) returns 20
```

* **Capacity.** A pipe is a `pipe_inode_info` with a ring of 16 `pipe_buffer` slots, each holding up to one page: 64 KiB. When it is full, `write()` blocks (or fails with `EAGAIN` with `O_NONBLOCK`). `fcntl(fd, F_SETPIPE_SZ, n)` changes it, up to `/proc/sys/fs/pipe-max-size` (1 MiB here) for an unprivileged process. When a user's pipes together exceed `pipe-user-pages-soft` (16384 pages), new pipes get only two pages.
* **No message boundaries.** Two writes of 10 bytes come out as one read of 20. A protocol over a pipe needs its own framing, such as a length prefix.
* **Atomic writes up to `PIPE_BUF`.** A write of up to 4096 bytes is never interleaved with writes from other processes. Larger writes from several writers can be interleaved, so several writers can share one pipe only if each message is at most 4096 bytes.
* **End of file and broken pipes.** `read()` returns 0 when every write end is closed. That is why a process must close the ends it does not use after `fork()`, or the reader never sees EOF. Writing when no reader is left raises `SIGPIPE`, which kills the process by default. With `SIGPIPE` ignored, `write()` fails with `EPIPE`. Daemons usually ignore it.

A **FIFO** (`mkfifo /run/app.fifo`) is a pipe with a name in the file system. The data never touches the disk: the file is only a meeting point. `open()` for reading blocks until a writer opens it, and the other way round, unless `O_NONBLOCK` is used.

For moving data between descriptors without copying it through user space, `splice()` moves pages between a pipe and a file or socket, and `vmsplice()` maps user pages into a pipe.

---

### UNIX Domain Sockets

---

A UNIX domain socket (`AF_UNIX`, also `AF_LOCAL`) uses the socket API but never leaves the machine: no IP headers, no checksums, no routing. It is the standard choice for a local client-server protocol. D-Bus, systemd's journal and notify sockets, Docker's API, X11 and Wayland, and OpenWrt's `ubus` are all built on it.

---

#### Three types

---

```text
SOCK_STREAM: 3 writes of 10 bytes, first read(100) returns 30
SOCK_SEQPACKET: 3 writes of 10 bytes, first read(100) returns 10
SOCK_DGRAM: 3 writes of 10 bytes, first read(100) returns 10
```

* **`SOCK_STREAM`**: a connected byte stream, like TCP. No boundaries: the three writes came out as one read. The usual choice, with framing on top.
* **`SOCK_DGRAM`**: messages, each read returns exactly one. Unlike UDP, UNIX datagrams are **reliable and ordered**. When the receiver's queue is full (`net.unix.max_dgram_qlen`, 512 here), the sender blocks instead of the message being dropped.
* **`SOCK_SEQPACKET`**: connected, reliable, ordered, and with message boundaries. It has the semantics most request/reply protocols want, and it is underused.

---

#### Names

---

* **Path names** (`/run/app.sock`): visible in the file system and protected by its permissions. The socket file stays after the server exits, so a server must `unlink()` it before `bind()`, which was step 1 in the old list here.
* **Abstract names** (Linux only): the first byte of `sun_path` is `\0`. Not in the file system, removed automatically when the last socket closes, and scoped to the network namespace. There are no file permissions, so the server must check the client's credentials.
* **`socketpair()`**: an unnamed, already connected pair, for a parent and its child.

---

#### The server side

---

<div style="text-align: center;">

![Connection-oriented socket exchange: the server calls socket, bind, listen and accept; the client calls socket and connect; then they exchange data with write and read, and close](../../assets/img/linux/sockets.png)

</div>

A connection-oriented server has two kinds of sockets:

* The **listening socket**, created by `socket()`, `bind()` and `listen()`. It never carries data. It only receives connection requests, which wait in its accept queue (the `listen()` backlog).
* One **connected socket** per client, returned by `accept()`. All data exchange with that client happens on it, and closing it ends that client's connection only.

A server with many clients must wait on all of these descriptors at once:

<div style="text-align: center;">

![Multiplexing with select: wait until a descriptor is ready; if it is the listening socket, accept a new client and add it to the set; otherwise serve the client that is ready, and remove it from the set when it disconnects](../../assets/img/linux/select.png)

</div>

`select()` is the classic way to do it, but its `fd_set` is a fixed bitmap of `FD_SETSIZE` = 1024 bits. A descriptor number of 1024 or more cannot be put in it: that is undefined behaviour, and glibc's `_FORTIFY_SOURCE` aborts the program. `select()` also scans the whole set on every call. Use `poll()` for a few descriptors and `epoll` for many:

```c
int ep = epoll_create1(EPOLL_CLOEXEC);
struct epoll_event ev = { .events = EPOLLIN, .data.fd = listen_fd };
epoll_ctl(ep, EPOLL_CTL_ADD, listen_fd, &ev);
for (;;) {
	struct epoll_event ready[64];
	int n = epoll_wait(ep, ready, 64, -1);
	for (int i = 0; i < n; i++) {
		int fd = ready[i].data.fd;
		if (fd == listen_fd) {                     /* a new client */
			int c = accept4(listen_fd, NULL, NULL, SOCK_NONBLOCK | SOCK_CLOEXEC);
			ev = (struct epoll_event){ .events = EPOLLIN, .data.fd = c };
			epoll_ctl(ep, EPOLL_CTL_ADD, c, &ev);
		} else if (serve(fd) <= 0) {              /* request served, or client gone */
			close(fd);                          /* also removes it from the epoll set */
		}
	}
}
```

Every mechanism that is a file descriptor fits into this loop: pipes, sockets, POSIX message queues, eventfd, `signalfd`, `timerfd`. That is a strong reason to prefer them over System V IPC and plain signal handlers.

---

#### Credentials and descriptor passing

---

A UNIX socket can carry two things no other mechanism can:

* **Who is on the other end.** `getsockopt(fd, SOL_SOCKET, SO_PEERCRED)` returns the PID, UID and GID of the peer, as the kernel saw them at `connect()`. A daemon uses it to authorize requests without passwords. Since Linux 6.5, `SO_PEERPIDFD` returns a pidfd, which cannot be confused with a later process that reuses the PID.
* **Open file descriptors.** An `SCM_RIGHTS` control message passes descriptors: the receiver gets a new descriptor for the same open file. This is how systemd hands sockets to services and how Wayland clients pass buffers to the compositor.

Together with `memfd_create()`, this is the modern way to share memory: no name in `/dev/shm`, nothing to clean up, and the receiver can check that the sender cannot change the size under it. [ipcfacts.c](/code/ipc/ipcfacts.c) creates a memfd, writes into it, seals its size, sends the descriptor over a `socketpair` and maps it in the child:

```text
receiver got fd 16 (sender's was 15), seals 0x7, peer is the sender: yes, uid 1000, reads "hello through a memfd"
ftruncate on the sealed memfd: Operation not permitted
```

The descriptor number differs (16, not 15): the kernel installs the open file in the receiver's table. The seals `0x7` are `F_SEAL_SEAL | F_SEAL_SHRINK | F_SEAL_GROW`, so the receiver can map the full size without fear of `SIGBUS` from a file that shrinks under it. `F_SEAL_WRITE` or `F_SEAL_FUTURE_WRITE` would also make it read-only.

---

### Message Queues

---

#### POSIX message queues

---

A POSIX message queue is a kernel object that holds whole messages, each with a priority. Any number of processes can open it by name, send to it and receive from it. Each message is received by **exactly one** receiver, so several workers can share one queue, but a queue is not a broadcast channel.

```c
struct mq_attr attr = { .mq_maxmsg = 10, .mq_msgsize = 128 };
mqd_t q = mq_open("/blog-demo", O_RDWR | O_CREAT, 0600, &attr);
mq_send(q, "low", 3, 1);
mq_send(q, "high", 4, 7);
mq_send(q, "low2", 4, 1);
char buf[128];                       /* must be >= mq_msgsize, or EMSGSIZE */
unsigned prio;
ssize_t n = mq_receive(q, buf, sizeof buf, &prio);
```

The correct prototypes are `int mq_send(mqd_t, const char *msg, size_t len, unsigned prio)` and `ssize_t mq_receive(mqd_t, char *buf, size_t len, unsigned *prio)`. The priority is returned through a pointer. [mqdemo.c](/code/ipc/mqdemo.c) runs exactly this:

```text
$ cat /dev/mqueue/blog-demo
QSIZE:11         NOTIFY:0     SIGNO:0     NOTIFY_PID:0
received "high" priority 7
received "low" priority 1
received "low2" priority 1
```

Highest priority first, and first in, first out within a priority. Linux shows each queue as a file in the `mqueue` file system: `QSIZE` is the number of bytes queued (3 + 4 + 4). `strace` shows that glibc removes the leading `/` and calls the `mq_open` system call directly. On Linux an `mqd_t` is a file descriptor, so a queue works with `epoll`. `mq_notify()` can also send a signal or start a thread when a message arrives in an empty queue.

The limits matter on a small system:

| Limit | Value here | Meaning |
|---|---|---|
| `/proc/sys/fs/mqueue/msg_max` | 10 | Largest `mq_maxmsg` an unprivileged process can ask for |
| `/proc/sys/fs/mqueue/msgsize_max` | 8192 | Largest `mq_msgsize`, in bytes |
| `/proc/sys/fs/mqueue/queues_max` | 256 | Queues in the system |
| `RLIMIT_MSGQUEUE` (`ulimit -q`) | 819200 | Bytes of queues per user, counting the maximum size of each queue, not its content |

A queue of 10 messages fills quickly. When it is full, `mq_send()` blocks, or fails with `EAGAIN` if the queue was opened with `O_NONBLOCK`. Size `mq_maxmsg` for the worst burst, and raise `msg_max` at boot if needed.

`mq_close()` closes this process's descriptor. `mq_unlink()` removes the **name** at once, so no new process can open it, but the queue itself lives until the last descriptor is closed. The kernel reference-counts it like any open file. The benchmark uses this to make queues that cannot leak: it unlinks them right after opening.

---

#### System V message queues

---

The older System V API (`msgget`, `msgsnd`, `msgrcv`, `msgctl`) identifies queues by an integer key, and selects messages by a `long` type instead of a priority. It performed like the POSIX queue in the latency test (8.6 µs). Its problems are elsewhere: its objects are not descriptors (no `poll`, no `epoll`), and they **persist until removed or until reboot**, even after every process using them has died. `ipcs` lists them and `ipcrm` removes them. The limits here are `kernel.msgmax` = 8192 bytes per message and `kernel.msgmnb` = 16384 bytes per queue. Use it to interoperate with existing software. New code should use POSIX queues or sockets.

---

### Shared Memory

---

#### Creating and mapping it

---

There are four ways to get memory shared between processes:

| Method | How | Use |
|---|---|---|
| Anonymous shared mapping | `mmap(NULL, len, PROT_READ \| PROT_WRITE, MAP_SHARED \| MAP_ANONYMOUS, -1, 0)` before `fork()` | Parent and children |
| POSIX shared memory | `shm_open("/name", O_CREAT \| O_RDWR, 0600)`, `ftruncate()`, `mmap(MAP_SHARED)` | Unrelated processes, by name. glibc opens `/dev/shm/name`, a tmpfs file |
| `memfd_create()` | An anonymous tmpfs file, passed with `SCM_RIGHTS` | Unrelated processes, without a global name, with seals |
| System V shared memory | `shmget()`, `shmat()` | Legacy; persists until `IPC_RMID` |

All four end the same way: page table entries in both processes that point to the same page frames. A store by one process is visible to the other at once, with no system call. `mmap()` returns a different virtual address in each process, so the region must never contain pointers. Store offsets from its start.

---

#### Synchronizing it

---

The kernel gives no ordering and no mutual exclusion for shared memory. That is the program's job:

* **Memory ordering.** Use C11 atomics. The writer fills the data and then publishes it with a release store of an index or a flag. The reader loads that flag with acquire semantics and only then reads the data. Plain variables and `volatile` are not enough on ARM, where the CPU reorders stores.
* **Locks.** A `pthread_mutex_t` in shared memory works across processes if it is initialized with `pthread_mutexattr_setpshared(PTHREAD_PROCESS_SHARED)`. Add `PTHREAD_MUTEX_ROBUST`: if a process dies while holding the lock, the next `pthread_mutex_lock()` returns `EOWNERDEAD` instead of blocking forever. Then call `pthread_mutex_consistent()` after repairing the data.
* **Sleeping and waking.** A futex is the kernel primitive under every pthread lock. `FUTEX_WAIT` sleeps only if a 32-bit word in shared memory still has the expected value, and `FUTEX_WAKE` wakes sleepers on that word. Between processes, use the non-`PRIVATE` operations. An eventfd in the `epoll` loop is the alternative when the reader also waits on sockets.
* **Single writer, many readers.** A sequence lock (seqlock) lets readers copy a consistent snapshot without ever blocking the writer: the writer increments a counter before and after each update, and a reader retries if the counter was odd or changed. It suits state that is updated often and read by many, such as statistics or a routing table.

The latency figure shows the trade-off. Spinning on shared memory answers in 0.1 µs, but burns a CPU core and requires the two processes to run on different cores. As soon as the reader sleeps on a futex, the round trip costs 8.7 µs, like any other mechanism. A common design is to spin briefly and then sleep, which is what glibc's adaptive mutexes and many ring buffers do.

---

### eventfd

---

`eventfd()` creates a descriptor around a 64-bit counter. `write()` adds to it, and `read()` returns the value and resets it to 0, or decrements it by 1 with `EFD_SEMAPHORE`. It carries no data, only "something happened" and how many times. It is the cheapest way to wake a thread or process that sits in `epoll`: 889 ns for a `write` + `read` here, less than a pipe, and one descriptor instead of two. Typical uses are the notification next to a shared-memory ring, and a KVM or VFIO interrupt delivered to user space.

---

### Signals

---

A signal is a notification sent to a process: a number, and for real-time signals one extra word of data. It interrupts whatever the process is doing. The kernel marks the signal pending, and the handler runs **the next time the target thread returns from the kernel to user space**. That is after a system call, an interrupt or a reschedule, not "at the highest priority". A process that is blocked in a system call is woken, and the call fails with `EINTR` unless the handler was installed with `SA_RESTART`.

For each signal, a process chooses the default action (terminate, terminate with a core dump, stop, continue or ignore), to ignore it, or to catch it with a handler installed with `sigaction()`. `SIGKILL` and `SIGSTOP` cannot be caught, blocked or ignored.

---

#### Standard and real-time signals

---

```text
sent 1000 SIGUSR1 and 1000 SIGRTMIN while blocked: handled 1 SIGUSR1, 1000 SIGRTMIN
```

* **Standard signals (1 to 31) are not queued.** While a signal is pending, more of the same are lost. 1000 `SIGUSR1` sent while it was blocked produced one handler call. A standard signal therefore means "at least once since you last looked", never a count.
* **Real-time signals (`SIGRTMIN` to `SIGRTMAX`) are queued** in order, each with the value passed to `sigqueue()`. All 1000 arrived. The queue is limited by `RLIMIT_SIGPENDING`, 21981 here.

---

#### Common signals

---

| Signal | Default | Sent when |
|---|---|---|
| `SIGINT` | Terminate | Ctrl-C on the terminal |
| `SIGTERM` | Terminate | `kill PID`; the polite request to stop. systemd and procd send it first |
| `SIGKILL` | Terminate | `kill -9 PID`, the OOM killer. Cannot be caught or blocked |
| `SIGHUP` | Terminate | Terminal hung up; by convention, daemons reload their configuration |
| `SIGUSR1`, `SIGUSR2` | Terminate | Defined by the application |
| `SIGCHLD` | Ignore | A child stopped or exited. The parent must call `waitpid()`, or the child stays a zombie |
| `SIGPIPE` | Terminate | Write to a pipe or socket with no reader |
| `SIGSEGV`, `SIGBUS` | Core dump | Invalid memory access; `SIGBUS` also for access beyond the end of a mapped file |
| `SIGABRT` | Core dump | `abort()`, failed `assert()` |
| `SIGALRM` | Terminate | `alarm()` or a timer expired |

The old version of this post said `SIGABRT` "cannot be blocked". It can be caught, but `abort()` still ends the process. [mqdemo.c](/code/ipc/mqdemo.c) installs a handler that returns:

```text
SIGABRT handler ran and returned
child: killed by signal 6
```

After the handler returns, `abort()` restores the default action and raises the signal again. The only ways out are to exit or `longjmp()` from the handler.

---

#### Signals done right

---

A handler interrupts the program at any instruction, so it may only call **async-signal-safe** functions (`write`, `_exit`, `sigaction` and a short list in `signal-safety(7)`; not `printf`, not `malloc`). The robust patterns are:

* Set a `volatile sig_atomic_t` flag in the handler, and check it in the main loop.
* Better: block the signals and read them from a **`signalfd`** in the `epoll` loop, as ordinary data, with no handler at all.
* Send with **`pidfd_send_signal()`** when the target is not your child, so the signal cannot reach a new process that reused the PID.

The signal latency in the benchmark (9.6 µs per round trip, with `sigqueue` and `sigwaitinfo`) is no worse than the other mechanisms. Signals are a poor data channel anyway: one word of data, and unreliable counts for standard signals. Use them for control: stop, reload, child exited.

---

### Choosing a Mechanism

---

| Need | Use |
|---|---|
| A parent streams output to or from a child | Pipe |
| A daemon serves requests from local clients | UNIX socket: `SOCK_SEQPACKET` for messages, `SOCK_STREAM` with framing. Check `SO_PEERCRED` |
| Many producers, one or more workers, priorities | POSIX message queue |
| Large or frequently updated data (frames, tables, statistics) | Shared memory (`memfd` passed over a UNIX socket), with atomics, a robust mutex or a seqlock, and an eventfd or futex to wake the reader |
| "Something happened", in an event loop | eventfd |
| Stop, reload, child exited | Signals, read through `signalfd` |
| Publish/subscribe between many services | A bus built on UNIX sockets: D-Bus, or `ubus` on OpenWrt |
| Communication between machines | TCP or UDP sockets |

On an embedded system, a few more rules help:

* **Prefer descriptors.** Everything that is a descriptor fits into one `epoll` loop with timers and sockets, and its lifetime is tied to the process: when the process dies, the kernel closes it. System V objects and named POSIX objects survive a crash and leak.
* **Size the queues for the worst case.** The defaults are small: 64 KiB per pipe, 10 messages per POSIX queue, 512 datagrams per UNIX socket. When a queue is full, a blocking sender stalls, and a non-blocking one must decide what to drop.
* **Count round trips, not microseconds.** Each round trip costs several microseconds on any mechanism, much more on a small CPU at a low clock. Batching saves more than any change of mechanism.
* **Measure on the target.** The ranking of mechanisms depends on the CPU, the kernel version, the mitigations and the message size, as the tables above show. The programs linked above build with any C compiler for the target.

---

### Summary

---

1. IPC either copies data through a kernel buffer (pipes, sockets, message queues) or maps the same pages into both processes (shared memory).
2. For small messages, the cost is the wake-up and the system calls, not the copy: 6 to 17 µs per round trip for every mechanism that sleeps on this machine, 0.1 µs for spinning on shared memory. CPU mitigations can double or triple the system call part.
3. For bulk data, pipes and UNIX sockets move 2 to 7 GB/s. Shared memory is faster only when the working set fits in the cache.
4. Pipes and stream sockets have no message boundaries. Datagram and seqpacket sockets and message queues have them. UNIX datagrams are reliable, unlike UDP.
5. UNIX sockets can authenticate the peer (`SO_PEERCRED`) and pass descriptors (`SCM_RIGHTS`). With `memfd` and seals, that is the cleanest way to share memory.
6. Standard signals are not queued; real-time signals are. Handlers may only call async-signal-safe functions, so prefer `signalfd`.
7. Prefer mechanisms that are file descriptors, size the queues for the worst case, and measure on the target.

---

### References

---

[1] M. Kerrisk, *The Linux Programming Interface*, No Starch Press, 2010, chapters 43 to 57 (pipes, FIFOs, System V and POSIX IPC, sockets). \
[2] Linux man-pages: `pipe(7)`, `unix(7)`, `mq_overview(7)`, `shm_overview(7)`, `memfd_create(2)`, `eventfd(2)`, `futex(2)`, `signal(7)`, `signal-safety(7)`, `signalfd(2)`, `select(2)`, `epoll(7)`, `sysvipc(7)`. https://man7.org/linux/man-pages/ \
[3] Linux 7.0 source: `fs/pipe.c`, `net/unix/af_unix.c`, `ipc/mqueue.c`, `ipc/msg.c`, `mm/memfd.c`, `fs/eventfd.c`, `kernel/futex/`, `kernel/signal.c`. https://git.kernel.org/pub/scm/linux/kernel/git/torvalds/linux.git \
[4] Linux kernel documentation, "Hardware vulnerabilities" (SRSO, TSA, Spectre v2) and the `mitigations=` parameter. https://docs.kernel.org/admin-guide/hw-vuln/index.html \
[5] U. Drepper, "Futexes Are Tricky," 2011. https://www.akkadia.org/drepper/futex.pdf \
[6] Code examples for UNIX and network sockets, message queues, shared memory and signals: https://github.com/DongTaTra/linux-system-programming
