---
title: 'Stack and Heap: Where a Program Lives in Memory, from Linux to Bare Metal'
description: 'Where text, rodata, data, bss, heap and stack go, measured on x86-64 Linux, 32-bit ARM Linux and bare-metal Cortex-M: the process address space, the brk heap and mmap threshold, stack limits and guard pages, the NULL guard, a linker script and startup code from scratch, measuring stack use with -fstack-usage and stack painting, four ways a stack overflow ends on a microcontroller (no guard, end of RAM, MPU guard, ARMv8-M MSPLIM), and heap fragmentation.'
pubDate: 'August 11 2022'
updatedDate: 'December 22 2026'
heroImage: '../../assets/hero/stackheap.jpg'
category: 'Embedded Linux'
---

Every C program has the same parts: code, constants, initialised variables, zeroed variables, a heap and a stack. Where those parts end up, and what happens when one grows into another, depends on the machine. On a Linux PC, a stack overflow kills the process with a clear signal. On a microcontroller, the same bug can overwrite your data and let the program carry on as if nothing had happened.

This post follows one set of rules across three kinds of system, and **every address and result below was measured**:

| System | How I ran it |
|---|---|
| x86-64 Linux | Linux 7.0, GCC 13.3, glibc 2.39, on a laptop |
| 32-bit ARM Linux | Debian's `armmp` kernel 6.12 with glibc 2.41, in QEMU `virt` (an ARMv7 board) |
| Bare-metal Cortex-M | GCC 14.2 (`arm-none-eabi`), newlib-nano, my own linker script and startup code, in QEMU `mps2-an385` (Cortex-M3) and `mps2-an505` (Cortex-M33) |

---

### The Sections a Compiler Produces

---

The compiler and linker sort everything into **sections**. Four of them hold your program; the heap and the stack do not exist in the file at all, because they are created when the program runs.

| Section | What goes there | Linux process | Microcontroller |
|---|---|---|---|
| `.text` | Machine code | Read and execute | Flash |
| `.rodata` | `const` globals, string literals, jump tables | Read-only | Flash, no RAM used |
| `.data` | Globals and `static` variables with a non-zero initial value | Read and write | RAM, with the initial values stored in flash |
| `.bss` | Globals and `static` variables that are zero or not initialised | Read and write, anonymous memory | RAM, zeroed by the startup code |

Some cases that surprise people:

```c
const int k_table[4] = {1, 2, 3, 4};  // .rodata
int g_init = 42;                      // .data
int g_zero;                           // .bss (not initialised means zero)
int g_also_zero = 0;                  // .bss too: a zero value is not stored in the file
static char s_buf[64 * 1024];         // .bss: 64 KiB of RAM, 0 bytes of file

const char *str = "hello";            // "hello" in .rodata, the pointer str in .data
char arr[] = "hello";                 // all six bytes in .data: arr is writable

void f(void)
{
	static int calls = 7;             // .data, even though it is inside a function
	int local;                        // the stack
	char *p = malloc(64);             // p on the stack, the 64 bytes on the heap
}
```

`.bss` costs nothing in the file, only a size. The x86-64 test program has a 64 KiB buffer, and the file is still only 20 KiB:

```text
$ size layout
   text	   data	    bss	    dec	    hex	filename
   3066	    672	  65600	  69338	  10eda	layout
$ ls -l layout
-rwxr-xr-x 1 user user 20096 ... layout
```

On a microcontroller this matters twice. `.data` uses **both** flash (the initial values) and RAM (the variables), while `.rodata` uses only flash. A lookup table declared without `const` therefore wastes RAM. On Harvard-architecture chips such as 8-bit AVR, `const` alone is not enough: the data is still copied to RAM unless you also put it in program memory with `PROGMEM` or `__flash`.

Two smaller points:

- `.rodata` is not the same as `const`. The compiler may place string literals and switch tables there on its own.
- Since GCC 10, `-fno-common` is the default. Two files that both declare `int counter;` without `extern` now give a "multiple definition" link error, which is the correct behaviour.

---

### A Process on Linux

---

On Linux every process has its own **virtual address space**. The MMU translates each address through the process's page tables, so two processes can use the same address for different memory. The kernel maps the sections of the ELF file and adds the heap, the stack, shared libraries and its own small helper pages.

This is the same test program, measured on both Linux systems:

![The address space of the same program on x86-64 and 32-bit ARM Linux, from /proc/self/maps](../../assets/img/programming/stack-heap-linux.svg)

The x86-64 run used `setarch -R` to switch off address randomisation, so the addresses are easy to read. This is the program's own map:

```text
$ setarch -R ./layout
main (text)   0x55555555528d
k_table       0x555555556010
"literal"     0x555555556056
g_init        0x555555558010
s_local       0x555555558014
g_zero        0x555555558040
s_buf         0x555555558060
malloc(64)    0x5555555692a0
malloc(1 MiB) 0x7ffff7e9e010
printf (libc) 0x7ffff7c60100
local         0x7fffffffd944
thread local  0x7ffff7bfeeb4
555555554000-555555555000 r--p 00000000 103:02 22687202   /tmp/.../layout
555555555000-555555556000 r-xp 00001000 103:02 22687202   /tmp/.../layout
555555556000-555555557000 r--p 00002000 103:02 22687202   /tmp/.../layout
555555557000-555555558000 r--p 00002000 103:02 22687202   /tmp/.../layout
555555558000-555555559000 rw-p 00003000 103:02 22687202   /tmp/.../layout
555555559000-555555569000 rw-p 00000000 00:00 0
555555569000-55555558a000 rw-p 00000000 00:00 0           [heap]
7ffff73ff000-7ffff7400000 ---p 00000000 00:00 0
7ffff7400000-7ffff7c00000 rw-p 00000000 00:00 0
7ffff7c00000-7ffff7c28000 r--p 00000000 103:02 25837910   /usr/lib/x86_64-linux-gnu/libc.so.6
...
7ffffffdd000-7ffffffff000 rw-p 00000000 00:00 0           [stack]
```

Read it from the bottom of the address space to the top:

- **The file is mapped in pieces by permission**, not by section name. `r-xp` holds `.text`. The first `r--p` holds `.rodata`, and the second is the RELRO area, which the dynamic linker makes read-only after relocation. `rw-p` holds `.data` and the first part of `.bss`. The rest of `.bss` (the 64 KiB buffer) is the anonymous mapping after it.
- **The heap starts right after `.bss`.** It is the area `brk()` moves. With randomisation on, the kernel adds a random gap first.
- **The program is a PIE** (position-independent executable), as every distribution builds by default. It loads at `0x555555554000` with randomisation off, and at a random address otherwise.
- **The top of the address space** holds shared libraries, large `malloc()` blocks, thread stacks and the main stack. The main stack is only 136 KiB at the moment, and the kernel grows it on demand.
- **Each thread stack has a guard page.** The 8 MiB thread stack sits on a 4 KiB `---p` page that has no permissions. Running off the end of the stack touches that page and raises SIGSEGV.

---

#### 32-bit ARM: The 3 GiB/1 GiB Split

---

A 32-bit CPU has 4 GiB of addresses for the process and the kernel together. Debian's ARM kernel is built with `CONFIG_VMSPLIT_3G`, so the kernel starts at `PAGE_OFFSET` = `0xC0000000` and the process gets the 3 GiB below it. The measurement agrees: the main stack is at `0xbec35000`, just under the split.

```text
Linux 6.12.122+deb13-armmp armv7l
mmap_min_addr: 4096
== /probe
main (text)   0x4008d9
k_table       0x400ce4
g_init        0x420090
g_zero        0x420098
malloc(64)    0x1887190
malloc(1 MiB) 0xb6d6f008
local         0xbec55d6c
thread local  0xb6d6ddbc
00400000-00401000 r-xp 00000000 00:02 7          /probe
0041f000-00420000 r--p 0000f000 00:02 7          /probe
00420000-00421000 rw-p 00010000 00:02 7          /probe
01887000-018a8000 rw-p 00000000 00:00 0          [heap]
b656e000-b656f000 ---p 00000000 00:00 0
b656f000-b6e70000 rw-p 00000000 00:00 0
b6e70000-b6f81000 r-xp 00000000 00:02 10         /lib/libc.so.6
...
bec35000-bec56000 rw-p 00000000 00:00 0          [stack]
beff4000-beff5000 r-xp 00000000 00:00 0          [sigpage]
beff5000-beff6000 r--p 00000000 00:00 0          [vvar]
beff6000-beff7000 r-xp 00000000 00:00 0          [vdso]
ffff0000-ffff1000 r-xp 00000000 00:00 0          [vectors]
```

Points that matter on an embedded Linux board:

- **ARM randomises less.** Over three boots the PIE loaded at `0x400000`, `0x4d0000` and `0x410000`. Debian's ARM kernel uses `CONFIG_ARCH_MMAP_RND_BITS=8`, which gives 256 possible pages, a 1 MiB range. The x86-64 kernel on my laptop uses 32 bits.
- **The address space is a real limit.** Each thread reserves 8 MiB by default, so 300 threads reserve 2.4 GiB of the 3 GiB. Those pages use no RAM until they are touched, but `pthread_create()` fails once the addresses run out. On a 32-bit board, set the thread stack size with `pthread_attr_setstacksize()`, or lower `ulimit -s` in the service's start script, because glibc uses the stack limit as the default thread stack size.
- **A 32-bit program on a 64-bit kernel gets almost all of 4 GiB.** The same test program built with `gcc -m32` and run on x86-64 Linux had its stack at `0xfff37274`. The split only applies to a 32-bit kernel.
- **`[vectors]` at `0xffff0000`** is the ARM exception vector page. It lies above `PAGE_OFFSET`, in kernel space, and is visible to user space only for the kuser helpers.

---

#### What Is at Address Zero

---

The first page of memory is never mapped, so that dereferencing a NULL pointer faults. The kernel refuses to map anything below `vm.mmap_min_addr`:

| System | `mmap_min_addr` |
|---|---|
| x86-64, Ubuntu kernel | 65536 (64 KiB) |
| Debian armhf kernel (`CONFIG_DEFAULT_MMAP_MIN_ADDR`) | 4096 (4 KiB) |

This protects more than `*NULL`. A pointer to a structure that is NULL still faults when you read a member at a small offset, `p->field`, as long as the offset is below this limit. On the ARM board that means 4 KiB. A large array indexed from a NULL base can pass the limit and reach real memory.

Older texts say the range from `0` to `0x08048000` is a 128 MiB "guard zone". It is not. `0x08048000` is simply the default link address of a non-PIE 32-bit x86 program. GCC still uses it with `-m32 -no-pie`:

```text
$ gcc -m32 -no-pie layout.c -o l32 && readelf -lW l32 | grep -m1 LOAD
  LOAD  0x000000 0x08048000 0x08048000 0x0041c 0x0041c R   0x1000
```

On 32-bit ARM the non-PIE link address is `0x00010000`, which the static build of the test program confirms. Today most programs are PIEs and load wherever the kernel puts them. The memory below the program is empty only because nothing was mapped there. The guard is `mmap_min_addr`.

---

#### The Stack on Linux

---

The main thread's stack grows down from the top of user space. The kernel extends it as the program touches pages below it, up to `RLIMIT_STACK`: 8 MiB by default (`ulimit -s` shows 8192). Past that point, the access faults and the process gets SIGSEGV. On the ARM board, a function that recursed with 1 KiB frames was stopped by the kernel:

```text
RLIMIT_STACK 8192 KiB, recursing with 1 KiB frames
[/probe -crash killed by signal 11]
```

Three protections work together here:

- **The stack guard gap.** The kernel keeps `stack_guard_gap` (256 pages, 1 MiB with 4 KiB pages) free below the main stack, so it cannot grow into a mapping that sits just below it.
- **Stack clash protection.** A single function with a 2 MiB local array could move the stack pointer past any guard in one step. `-fstack-clash-protection` makes the compiler touch every page as it allocates a large frame. Ubuntu and Fedora enable it by default. The microcontroller section below shows the same problem without an MMU.
- **The stack protector** (`-fstack-protector-strong`) is a different thing. It places a random canary between local buffers and the return address, and checks it before the function returns. It catches a buffer overflow inside one frame, not the stack running out.

---

#### The Heap on Linux

---

`malloc()` is a library function, not a system call. glibc's allocator gets memory from the kernel in two ways, and `strace` shows both:

```c
void *a = malloc(64);          // first call: malloc sets up the main arena with brk
void *b = malloc(100 * 1024);  // below the 128 KiB mmap threshold: still from the brk heap
void *c = malloc(200 * 1024);  // above it: its own mmap
free(c);                       // munmap immediately
void *d = malloc(200 * 1024);  // the threshold has grown to 200 KiB: now from brk
```

```text
$ setarch -R strace -e trace=brk,mmap,munmap ./alloc
brk(NULL)                               = 0x555555559000
brk(0x55555557a000)                     = 0x55555557a000
mmap(NULL, 208896, PROT_READ|PROT_WRITE, MAP_PRIVATE|MAP_ANONYMOUS, -1, 0) = 0x7ffff7f6c000
munmap(0x7ffff7f6c000, 208896)          = 0
brk(0x5555555c5000)                     = 0x5555555c5000
```

What this shows:

- **Small blocks** come from the brk heap. glibc moved the break by 132 KiB at the first call and served both `a` and `b` from that.
- **Blocks of 128 KiB or more** get their own `mmap()`. `free()` returns them to the kernel at once.
- **The threshold adapts.** After a 200 KiB mmapped block is freed, glibc raises the threshold above 200 KiB, and the second 200 KiB request came from brk. Set `M_MMAP_THRESHOLD` with `mallopt()`, or with the glibc tunable `glibc.malloc.mmap_threshold`, if you need fixed behaviour.
- **Threads get their own arenas** to avoid lock contention. On a board with little RAM and many threads, this can raise memory use. `MALLOC_ARENA_MAX=2` limits it.
- **Other C libraries behave differently.** musl, used by OpenWrt and Alpine, has its own allocator with other thresholds, so measure on the target.

Freed memory inside the brk heap usually stays with the process: the heap can only shrink from its top end. And a successful `malloc()` does not mean the memory exists, because Linux overcommits. The [OOM post](/blog/oom/) covers what happens when those pages are finally touched.

---

### Bare Metal: One Address Space, No MMU

---

A Cortex-M microcontroller has no MMU and no operating system to create a process. The address map is fixed by the chip: flash at one address, RAM at another, peripherals above. **You** decide where the sections go, in the linker script. Your startup code does what the kernel and the C library did on Linux.

![The flash and RAM layout of a Cortex-M3 firmware image, and four measured outcomes of the same stack overflow](../../assets/img/programming/stack-heap-mcu.svg)

This is the linker script I used. It is the classic layout that most vendor templates generate: the heap grows up from the end of `.bss`, and the stack grows down from the top of RAM.

```text
MEMORY { FLASH (rx) : ORIGIN = 0x00000000, LENGTH = 256K
         RAM  (rwx) : ORIGIN = 0x20000000, LENGTH = 64K }
STACK_SIZE = 4K;
SECTIONS {
  .isr_vector : { KEEP(*(.isr_vector)) } > FLASH
  .text   : { *(.text*) } > FLASH
  .rodata : { *(.rodata*) . = ALIGN(4); } > FLASH
  .data   : { __data_start = .; *(.data*) . = ALIGN(4); __data_end = .; } > RAM AT > FLASH
  __data_load = LOADADDR(.data);
  .bss (NOLOAD) : { __bss_start = .; *(.bss*) *(COMMON) . = ALIGN(4); __bss_end = .; } > RAM
  __heap_start = .;
  __stack_top = ORIGIN(RAM) + LENGTH(RAM);
  __stack_bottom = __stack_top - STACK_SIZE;
  __heap_limit = __stack_bottom;
  ASSERT(__heap_start <= __stack_bottom, "RAM overflow: no room for the stack")
}
```

The key line is `> RAM AT > FLASH`. It gives `.data` two addresses: the **VMA**, where the code expects it (RAM), and the **LMA**, where the linker stores it (flash). `objdump` shows both:

```text
$ arm-none-eabi-objdump -h layout.elf
  3 .data   0000005c  20000000  0000063c  00020000  2**2
                      VMA       LMA
```

The startup code copies those 92 bytes into RAM and zeroes `.bss` before `main()` runs. Until then, every initialised global contains whatever was in RAM at power-on.

```c
void reset_c(void)
{
	uint32_t *src = __data_load, *dst = __data_start;   /* .data: copy initial values from flash */
	while (dst < __data_end) *dst++ = *src++;
	for (dst = __bss_start; dst < __bss_end; ) *dst++ = 0;  /* .bss: zero */
	main();
}

__attribute__((section(".isr_vector"), used)) void (*const vectors[16])(void) = {
	(void (*)(void))__stack_top, Reset_Handler, NMI_Handler, HardFault_Handler, /* ... */
};
```

There is no code that sets up the stack. The first word of the vector table is the initial stack pointer: the Cortex-M core loads it into `MSP` at reset, before it runs a single instruction. That is why C code can run from the reset handler on.

The program prints where things landed:

```text
vectors/text  0x00000235
crc_table     0x00000634
boot_count    0x20000004
rx_buf        0x2000005c
heap start    0x20000368
malloc(100)   0x20000370
stack bottom  0x2000f000
local         0x2000ffe4
stack top     0x20010000
```

(`main` is at an odd address because bit 0 marks Thumb code in a function pointer.) The `ASSERT` catches a static overflow at build time. When I made a `.bss` buffer too big, the link failed:

```text
ld: RAM overflow: no room for the stack
collect2: error: ld returned 1 exit status
```

That check only proves the stack **fits** in the linker's plan. Nothing at run time keeps the stack inside its 4 KiB.

---

### Measuring How Much Stack You Use

---

On a microcontroller you choose the stack size, and every RTOS task has its own stack. Too little crashes, too much wastes RAM. There are two ways to measure, and you need both.

---

#### Statically: Ask the Compiler

---

`-fstack-usage` writes a `.su` file with the frame size of each function. `-Wstack-usage=N` warns when a function needs more than `N` bytes:

```text
$ arm-none-eabi-gcc -mcpu=cortex-m3 -Os -fstack-usage -Wstack-usage=128 -c main.c
main.c:17:36: warning: stack usage is 136 bytes [-Wstack-usage=]
$ cat main.su
main.c:17:36:parse	136	static
```

`static` means the size is fixed. `dynamic` means `alloca()` or a variable-length array, and `dynamic,bounded` means the compiler could find a limit. The worst case for the whole program is the deepest path through the call graph. GCC's `-fcallgraph-info=su` writes the graph, and tools such as `puncover` or the Python script `avstack` walk it. Recursion and calls through function pointers break this analysis. Then you must give a bound yourself, or avoid recursion entirely, as MISRA C does.

---

#### Dynamically: Paint the Stack

---

Fill the stack with a known pattern at reset, run the device through its worst cases, then look for the deepest word that changed. My reset handler paints the stack with `0xA5A5A5A5` before it calls any C code:

```c
uint32_t stack_high_water(void)
{
	uint32_t *p = __stack_bottom;
	while (p < __stack_top && *p == 0xA5A5A5A5u) p++;
	return (uint8_t *)__stack_top - (uint8_t *)p;
}
```

The test function `parse()` puts a 128-byte buffer on the stack and calls itself:

```text
high water before parse(): 16
high water after parse(10): 1512
high water after parse(20): 2872
```

The numbers match the static figure exactly. Each call costs 136 bytes, a 4-byte `push {lr}` plus `sub sp, #132`. `parse(10)` makes 11 calls: 11 × 136 + 16 = 1512. Twenty-one calls: 21 × 136 + 16 = 2872. FreeRTOS uses the same method: `uxTaskGetStackHighWaterMark()` scans for its fill byte, which is also `0xA5`.

Painting measures only what the test actually ran. Static analysis covers every path but cannot follow function pointers. Neither one sees interrupts, which you must add yourself:

- **Every exception pushes a frame onto the current stack.** On Cortex-M it is 8 words (32 bytes) without floating point, and 26 words (104 bytes) when the FPU context is saved. On ARMv8-M with the Security Extension, a Non-secure interrupt that arrives during Secure code adds more.
- **Nested interrupts add up.** With an RTOS, handlers run on `MSP` and tasks on `PSP`, so the main stack must hold the deepest nesting of handlers, and every task stack must still hold one exception frame.

A common rule is to measure the high-water mark and add 25 to 50 percent margin.

---

### When the Stack Overflows on a Microcontroller

---

To see what an overflow does, I called `parse(40)`: 41 frames of 136 bytes, 5.6 KiB in a 4 KiB stack. RAM was filled to the end, as in a real product, so the heap lies directly below the stack. A 64-byte configuration block was allocated there with `malloc()` before the call.

---

#### 1. No Guard: Silent Corruption

---

On both the Cortex-M3 and the Cortex-M33, without any protection:

```text
cfg block      0x2000ef68
stack bottom   0x2000f000
call depth 40
returned normally
cfg words changed: 15
```

The program returned normally, and 15 of the 16 words of the configuration block were overwritten (the sixteenth happened to receive the same value). The Cortex-M33 gave the same result. Nothing faulted, nothing was logged. In a product, this kind of bug shows up weeks later as a motor speed that "changed by itself". With a call depth of 20, the stack stayed within 4 KiB and nothing changed.

---

#### 2. Stack at the Bottom of RAM: It Depends on the Chip

---

A common trick is to put the stack **below** `.data`, at the start of RAM, so an overflow leaves RAM instead of running into the heap. The idea is that the access below RAM causes a bus fault. On QEMU's AN385 model it did fault, but not the way the trick promises:

```text
*** fault, exception 3
CFSR  0x00020000
HFSR  0x40000000
frame 0x1ffffa88
```

The address range below `0x20000000` is "reserved" in this model and **ignores writes**. The stack frames went nowhere, and the fault came later, from a garbage return address: `CFSR` = `0x00020000` is an INVSTATE UsageFault, raised by a jump to an address without the Thumb bit, and escalated to HardFault (`HFSR` FORCED) because the UsageFault handler was not enabled. Whether this trick gives a clean bus fault depends on what the chip's address map has below RAM. Some chips have a reserved region that faults, some have a bootloader ROM, some mirror RAM. Check the reference manual, and do not rely on it alone.

---

#### 3. An MPU Guard Region: Mind the Frame Size

---

On ARMv7-M (Cortex-M3, M4, M7) the usual protection is an MPU region with no access at the bottom of the stack. I set a 32-byte region at `0x2000f000` and enabled the MemManage fault:

```c
*MPU_RNR  = 0;
*MPU_RBAR = (uint32_t)__stack_bottom;                    /* aligned to the region size */
*MPU_RASR = (1u << 28) | (0u << 24) | (4u << 1) | 1u;    /* XN, no access, 32 bytes, enable */
*MPU_CTRL = (1u << 2) | 1u;                              /* default map for the rest, enable */
SCB_SHCSR |= 1u << 16;                                   /* MEMFAULTENA */
```

```text
*** fault, exception 4
CFSR  0x00000082
MMFAR 0x2000f000
frame 0x2000efd8
```

It caught the overflow: MemManage (exception 4), `CFSR` = `0x82` (a data access violation, with a valid fault address), at the start of the guard. But look at where the exception frame went: `0x2000efd8`, **below** the guard. `parse()` allocates its frame with a single `sub sp, #132`, which moved the stack pointer past the whole 32-byte guard without touching it. The function then wrote its buffer from the bottom up, through heap memory, until it reached the guard from below.

**A guard region must be larger than the largest stack frame**, plus the exception frame. Find the largest frame in the `.su` files, or keep large buffers off the stack. This is the same stack clash problem that `-fstack-clash-protection` solves on Linux.

---

#### 4. ARMv8-M Stack Limit: Caught at the Instruction

---

ARMv8-M Mainline (Cortex-M33, M35P, M55, M85) has stack limit registers, `MSPLIM` and `PSPLIM`. The core checks **every update of the stack pointer** against the limit, so the size of the frame does not matter. I set `MSPLIM` to the bottom of the stack and enabled UsageFault:

```c
__asm__ volatile("msr msplim, %0" :: "r"(__stack_bottom));
SCB_SHCSR |= 1u << 18;   /* USGFAULTENA */
```

```text
*** fault, exception 6
CFSR  0x00100000
frame 0x3800f058
```

UsageFault, `CFSR` bit 20: **STKOF**. The exception frame is at `0x3800f058`, above the limit at `0x3800f000`. The faulting instruction was the `sub sp, #132` itself, so not one byte was written below the limit. ARMv8-M Baseline (Cortex-M23) has the limit registers only in the Secure state.

My first attempt locked up the CPU. QEMU reported:

```text
qemu: fatal: Lockup: can't escalate 3 to HardFault (current priority -1)
```

My fault handler switched to a separate fault stack, which lay below `MSPLIM`. So the handler's first push caused a second stack overflow, inside HardFault, which the core cannot handle, so it locked up. **A handler that changes stacks must move the limit first.** On a real chip, lockup either halts the core or, on many MCUs, triggers a reset with no log.

| Protection | Cores | Result here |
|---|---|---|
| None | All | Silent corruption, program continues |
| Stack at the start of RAM | All | Depends on what the chip has below RAM; here a late fault |
| MPU guard region | ARMv7-M and ARMv8-M with an MPU | Fault, but a large frame can jump over the guard |
| `MSPLIM` / `PSPLIM` | ARMv8-M Mainline | Fault at the instruction that crosses the limit |

RTOSes use these features for you. FreeRTOS's ARMv8-M ports set `PSPLIM` for each task. Zephyr uses MPU guards on ARMv7-M and the limit registers on ARMv8-M (`CONFIG_HW_STACK_PROTECTION`). FreeRTOS's software check, `configCHECK_FOR_STACK_OVERFLOW 2`, only looks at the last 16 bytes of the task stack when a task is switched out, so it finds an overflow after the damage is done.

---

### The Heap on a Microcontroller

---

newlib's `malloc()` asks for memory through `_sbrk()`, which the firmware provides. Mine hands out the space between the end of `.bss` and the bottom of the stack, and refuses requests beyond that:

```c
extern char __heap_start[], __heap_limit[];
static char *brk_ = __heap_start;
void *_sbrk(ptrdiff_t inc)
{
	if (brk_ + inc > __heap_limit) { errno = ENOMEM; return (void *)-1; }
	char *old = brk_; brk_ += inc; return old;
}
```

Many vendor `_sbrk()` versions compare against the current stack pointer instead. The heap can then grow into space the stack needs later, and the overflow above happens without any deep recursion.

On a microcontroller, running out of heap is not the only risk. **Fragmentation** is the bigger one, because there is no MMU to rearrange physical pages behind the program. With an 8 KiB heap, I allocated 512-byte blocks until `malloc()` failed, then freed every other block:

```text
512-byte blocks allocated: 14
free bytes in the heap: 3640
malloc(1024) FAILED
```

3640 bytes are free, but no 1024 bytes are free in one piece. A device that allocates and frees buffers of different sizes for weeks can reach this state, and the failure depends on the order of events, so it rarely appears in testing.

This is why embedded coding standards restrict the heap. MISRA C:2012 Rule 21.3 forbids `malloc()` and `free()`. The usual alternatives:

- **Static allocation.** Declare buffers as globals, so the linker checks that they fit. FreeRTOS supports this for tasks, queues and timers with `configSUPPORT_STATIC_ALLOCATION`.
- **Allocate only at start-up.** Use `malloc()` during initialisation and never call `free()`. Without `free()` there can be no fragmentation.
- **Fixed-size pools.** Use blocks of one size per pool, so any free block fits any request. FreeRTOS's `heap_4` merges adjacent free blocks, and Zephyr has memory slabs.

---

### Stack Versus Heap

---

| | Stack | Heap |
|---|---|---|
| Lifetime | Until the function returns | Until `free()` |
| Size | Known at compile time (except `alloca` and VLAs) | Chosen at run time |
| Cost | One instruction to adjust the stack pointer | A search in the allocator, and a lock with threads |
| Linux, when it runs out | SIGSEGV at `RLIMIT_STACK` or a guard page | `malloc()` returns NULL rarely; usually the OOM killer acts later |
| Bare metal, when it runs out | Silent corruption, unless an MPU or `MSPLIM` guard is set | `malloc()` returns NULL, possibly because of fragmentation |
| Typical embedded rule | Measure, add margin, guard it | Allocate at start-up only, or use pools |

Stack memory is also fast to use because it is reused constantly, so it is almost always in the cache. Heap blocks can be scattered across memory.

---

### Checklist

---

- Run `size` (or `arm-none-eabi-size`) and read the linker map. Know how much flash and RAM each section uses.
- Mark tables `const` so they stay in flash.
- Measure the stack two ways: `-fstack-usage` for every function, painting for the real worst case. Add the interrupt frames.
- Guard the stack in hardware: `MSPLIM`/`PSPLIM` on ARMv8-M, or an MPU region larger than your largest frame on ARMv7-M.
- On Linux, set thread stack sizes explicitly on 32-bit systems, and keep `-fstack-clash-protection` and `-fstack-protector-strong` enabled.
- Avoid `free()` in long-running firmware, or use fixed-size pools.

---

### Summary

---

1. The compiler puts code in `.text`, constants in `.rodata`, initialised variables in `.data` and zeroed ones in `.bss`. The heap and the stack only exist at run time.
2. On Linux, each process gets its own virtual address space: sections at the bottom, the brk heap above them, libraries, large allocations and thread stacks near the top, and the main stack at the top. A 32-bit ARM kernel gives a process 3 GiB.
3. The NULL guard is `mmap_min_addr`: 64 KiB on x86-64 and 4 KiB on Debian's ARM kernel. `0x08048000` is only an old link address.
4. glibc serves small blocks from brk and blocks of 128 KiB or more from `mmap()`, with a threshold that adapts.
5. On a microcontroller, the linker script and startup code create the layout. `.data` lives in flash and is copied to RAM at reset, and the first vector-table word is the initial stack pointer.
6. Without a guard, a stack overflow on a microcontroller corrupts memory silently. An MPU guard can be jumped over by a large frame. ARMv8-M's stack limit registers catch the overflow at the instruction that causes it.
7. On bare metal, heap fragmentation can make `malloc()` fail while plenty of memory is free. Prefer static allocation, start-up-only allocation or pools.

---

### References

---

[1] Linux kernel documentation, "Documentation for /proc/sys/vm/" (`mmap_min_addr`) and "The /proc Filesystem" (`/proc/PID/maps`). https://docs.kernel.org/admin-guide/sysctl/vm.html \
[2] glibc manual, "Memory Allocation Tunables" and `mallopt(3)` (`M_MMAP_THRESHOLD`). https://www.gnu.org/software/libc/manual/html_node/Memory-Allocation-Tunables.html \
[3] GCC manual, "Developer Options" (`-fstack-usage`, `-fcallgraph-info`) and "Warning Options" (`-Wstack-usage`). https://gcc.gnu.org/onlinedocs/gcc/Developer-Options.html \
[4] Arm, "ARMv7-M Architecture Reference Manual" (DDI 0403), B3.5 Protected Memory System Architecture and B1.5 exception model. \
[5] Arm, "Armv8-M Architecture Reference Manual" (DDI 0553), stack limit checks (`MSPLIM`, `PSPLIM`, `UFSR.STKOF`). \
[6] GNU ld manual, "Output Section LMA" and "MEMORY Command". https://sourceware.org/binutils/docs/ld/ \
[7] FreeRTOS, "Stack Usage and Stack Overflow Checking". https://www.freertos.org/Documentation/02-Kernel/02-Kernel-features/09-Memory-management/02-Stack-usage-and-stack-overflow-checking \
[8] Zephyr Project, "Memory Protection" and "Thread Stack Objects". https://docs.zephyrproject.org/latest/kernel/usermode/memory_domain.html \
[9] QEMU documentation, "Arm MPS2 and MPS3 boards". https://www.qemu.org/docs/master/system/arm/mps2.html \
[10] MISRA C:2012, Rule 21.3: the memory allocation and deallocation functions of `<stdlib.h>` shall not be used.
