---
title: 'C and Rust: What the Compiler Does With Your Program'
description: 'The same small programs compiled with gcc and rustc and inspected at every stage: preprocessing, GIMPLE and RTL, assembly, relocations and linking for C; AST, HIR, THIR, MIR, LLVM IR and linking for Rust. What the borrow checker buys in generated code, how both languages treat integer overflow, where monomorphization goes, and why Rust binaries are larger and builds are slower.'
pubDate: 'August 8 2025'
updatedDate: 'December 22 2026'
heroImage: '../../assets/hero/c_rust.jpg'
category: 'Programming & Tools'
---

C and Rust compile to the same kind of machine code, often through very similar optimisers. The difference is what the compiler *knows* while it compiles. A C compiler sees text that was pasted together by a preprocessor and must assume the worst about pointers. A Rust compiler sees a whole crate with types, lifetimes and ownership, and it passes some of that knowledge down to the optimiser.

This post follows small programs through both compilers and looks at the real output of each stage. Every listing below was produced on x86-64 Linux with **gcc 13.3** and **rustc 1.100.1** (November 2026), plus the nightly 1.103 compiler for two internal dumps that stable does not print.

![The gcc and rustc pipelines side by side](../../assets/img/programming/c-rust-pipelines.svg)

---

### Compiling C

---

The `gcc` command is a driver. It does not compile anything itself, it runs other programs. `gcc -### -O2 hello.c -o hello` prints them without running them:

| Program | Stage | Output |
|---|---|---|
| `cc1` | Preprocessing and compilation | Assembly text (`.s`) |
| `as` | Assembly | Object file (`.o`) |
| `collect2`, which runs `ld` | Linking | Executable |

The example used throughout this section:

```c
#include <stdio.h>

#define SQUARE(x) ((x) * (x))

int main(void)
{
	int n = 7;
	printf("%d\n", SQUARE(n));
	return 0;
}
```

---

#### Preprocessing

---

`gcc -E` stops after the preprocessor. Comments are removed, macros are expanded, and every `#include` is replaced by the full text of the header. The 10 lines above become **823 lines**, almost all of them from `stdio.h`:

```c
int main(void)
{
 int n = 7;
 printf("%d\n", ((n) * (n)));
 return 0;
}
```

This is the oldest design decision in C and it still has consequences:

- **Macros are text substitution, not functions.** `SQUARE(i++)` expands to `((i++) * (i++))`, which is undefined behaviour.
- **Every file re-reads every header.** A project with 1,000 `.c` files that each include the same large headers parses those headers 1,000 times. This is why precompiled headers exist, and one reason why C++ builds are slow.
- **The compiler never sees your program as a whole.** Each `.c` file is a separate *translation unit*, compiled alone. Only the linker sees all of them, and by then most type information is gone.

---

#### Compilation: GENERIC, GIMPLE, RTL

---

`cc1` parses the preprocessed text into **GENERIC**, a tree, and lowers it to **GIMPLE**, a simple three-address form. `-fdump-tree-gimple` shows it:

```text
int main ()
{
  int D.3380;

  {
    int n;

    n = 7;
    _1 = n * n;
    printf ("%d\n", _1);
    D.3380 = 0;
    return D.3380;
  }
}
```

Most optimisations run on GIMPLE in SSA form, where every variable is assigned exactly once. After them, `-fdump-tree-optimized` shows what is left:

```text
int main ()
{
  <bb 2> [local count: 1073741824]:
  __printf_chk (2, "%d\n", 49);
  return 0;
}
```

Two things happened. `7 * 7` was computed at compile time. And `printf` became `__printf_chk`: Ubuntu enables `_FORTIFY_SOURCE` by default, so the header redirects the call to a checked version. GIMPLE is then lowered to **RTL**, which is close to machine instructions and is where registers are allocated, and finally printed as assembly.

---

#### Assembly

---

`gcc -O2 -S` stops after the assembly text. Without the directives, `main` is:

```text
main:
	endbr64
	subq	$8, %rsp
	movl	$49, %edx
	movl	$2, %edi
	xorl	%eax, %eax
	leaq	.LC0(%rip), %rsi
	call	__printf_chk@PLT
	xorl	%eax, %eax
	addq	$8, %rsp
	ret
```

`endbr64` is the landing pad for Intel CET indirect-branch tracking, also on by default on Ubuntu. The arguments go into `%edi`, `%rsi` and `%edx` as the System V ABI requires, and `%eax` is set to 0 because `printf` is variadic: `%al` tells it how many vector registers hold arguments.

---

#### Object File and Relocations

---

`as` turns the text into machine code in an ELF object file. The code is final, but **addresses are not**: the object does not know where the string will be or where `__printf_chk` is. `nm` and `readelf -r` show what is missing:

```text
0000000000000000 r .LC0
0000000000000000 T main
                 U __printf_chk

  Offset          Type           Sym. Name + Addend
000000000017  R_X86_64_PC32     .LC0 - 4
00000000001c  R_X86_64_PLT32    __printf_chk - 4
```

`U` means undefined: this object uses the symbol but does not contain it. Each relocation is an instruction to the linker: "at offset 0x1c, write the distance to `__printf_chk`, through the PLT".

---

#### Linking

---

The linker joins the objects and the C runtime start files, fills in every relocation and decides the final layout. `__printf_chk` is in `libc.so.6`, so it is not copied into the program. The linker records the dependency, and the dynamic loader `ld-linux-x86-64.so.2` binds it at run time. The result is **15,968 bytes**.

---

### Compiling Rust

---

`rustc` does more of the work itself: it parses, checks and optimises, then uses LLVM to produce machine code. `cargo` is the build tool that calls `rustc` once for each crate.

The unit of compilation is the **crate**, not the file. All modules of a crate are compiled together, so the compiler sees the whole crate at once. There is no preprocessor. Instead of headers, a compiled crate ships a **`.rmeta`** file with its types, function signatures and the MIR of its generic and inline functions. Crates that depend on it read that file. They do not parse source text again.

The example for this section:

```rust
fn sum(v: &[i32]) -> i32 {
    let mut total = 0;
    for x in v {
        total += x;
    }
    total
}

fn main() {
    let v = vec![1, 2, 3, 4];
    println!("{}", sum(&v));
}
```

---

#### Parsing, Macros and Names: the AST

---

The lexer turns the text into tokens and the parser builds an **AST**. Then two things are done repeatedly until nothing changes: **macro expansion**, which turns `println!` and `vec!` into ordinary code, and **name resolution**, which finds what every path refers to. Unlike C macros, Rust macros work on token trees and are hygienic: a variable introduced inside a macro cannot capture a variable of the same name at the call site.

---

#### HIR: Removing the Syntax Sugar

---

The AST is lowered to the **HIR**. Constructs that are only convenient syntax are replaced by simpler ones. The nightly flag `-Zunpretty=hir` shows what the `for` loop really is:

```rust
let _t =
    match into_iter(v) {
        mut iter =>
            loop {
                match next(&mut iter) {
                    None {} => break,
                    Some { 0: x } => { total += x; }
                }
            },
    };
```

A `for` loop is a call to `IntoIterator::into_iter`, then a `loop` that calls `Iterator::next` until it returns `None`. This is why any type that implements `IntoIterator` works in a `for` loop. The language has no special cases for arrays or ranges.

**Type checking** runs on the HIR. It infers the types that you did not write, like the type of `total`, and **trait solving** finds which `impl` provides each method. Here, `+=` on an `i32` and a `&i32` resolves to `impl AddAssign<&i32> for i32`.

---

#### THIR and MIR

---

The **THIR** is a fully typed version of the HIR, used to check that every `match` covers all cases. It is then lowered to the **MIR**, a control-flow graph of basic blocks. `rustc --emit=mir` prints it on stable:

```text
bb0: {
    _2 = const 0_i32;
    _3 = <&[i32] as IntoIterator>::into_iter(copy _1) -> [return: bb1, unwind continue];
}
bb1: {
    _4 = move _3;
    goto -> bb2;
}
bb2: {
    _6 = &mut _4;
    _5 = <std::slice::Iter<'_, i32> as Iterator>::next(copy _6) -> [return: bb3, unwind continue];
}
bb3: {
    _7 = discriminant(_5);
    switchInt(move _7) -> [0: bb6, 1: bb5, otherwise: bb4];
}
bb5: {
    _8 = copy ((_5 as Some).0: &i32);
    _10 = &mut _2;
    _9 = <i32 as AddAssign<&i32>>::add_assign(move _10, copy _8) -> [return: bb2, unwind continue];
}
bb6: {
    _0 = copy _2;
    return;
}
```

Every local is a numbered slot, every call names its exact implementation, and every call that can panic has an `unwind` edge. The MIR is the most important representation in rustc, because three things happen on it:

1. **Borrow checking.** The control-flow graph tells the checker exactly where each reference is created and where it is last used.
2. **MIR optimisations**, which work on generic code once instead of on each copy.
3. **Monomorphization collection**: the compiler walks the graph to find every generic function and the concrete types it is used with.

---

#### Code Generation and Linking

---

MIR is translated to **LLVM IR**, one module per *codegen unit*. A crate is split into several units so that LLVM can optimise them in parallel, at a small cost in cross-unit optimisation. LLVM optimises the IR and emits object files.

The final link is done by the system C compiler, `cc`, used as a driver. `--print link-args` shows the details: since Rust 1.90, the x86-64 Linux target links with the bundled **`rust-lld`** (`-fuse-ld=lld`) by default. `libstd`, `libcore` and `liballoc` are linked **statically** from their `.rlib` files. The C library is still dynamic. `ldd` on the program shows `libc.so.6` and `libgcc_s.so.1`, which provides the stack unwinder used by panics.

---

### What Ownership Gives the Optimiser

---

The borrow checker is usually explained as a safety feature. It is also an optimisation. Consider a function that adds `*b` to `*a` twice:

```c
void add_twice(int *a, const int *b)
{
	*a += *b;
	*a += *b;
}
```

```rust
pub fn add_twice(a: &mut i32, b: &i32) {
    *a += *b;
    *a += *b;
}
```

gcc 13 `-O2` for C, and rustc `-O` for Rust:

| C | C with `restrict` | Rust |
|---|---|---|
| `movl (%rsi), %eax`<br>`addl (%rdi), %eax`<br>`movl %eax, (%rdi)`<br>`addl (%rsi), %eax`<br>`movl %eax, (%rdi)` | `movl (%rsi), %eax`<br>`addl %eax, %eax`<br>`addl %eax, (%rdi)` | `movl (%rsi), %eax`<br>`addl %eax, %eax`<br>`addl %eax, (%rdi)` |

In C, `a` and `b` may point to the same `int`. After the first store to `*a`, the compiler must load `*b` again, because it may have changed. In Rust, a `&mut i32` cannot coexist with any other reference to the same value. rustc marks both parameters `noalias` in the LLVM IR:

```text
define void @add_twice(ptr noalias ... dereferenceable(4) %a,
                       ptr noalias ... readonly ... dereferenceable(4) %b)
```

LLVM loads `*b` once and computes `*a + 2 * *b`, which is exactly what C produces with `restrict`.

The difference is in what happens when the promise is broken. Called with `add_twice_restrict(&y, &y)` and `y = 1`, the C program **compiles without a warning** and prints **3**: undefined behaviour. Without `restrict` the correct answer is 4. The Rust call `add_twice(&mut x, &x)` does not compile:

```text
error[E0502]: cannot borrow `x` as immutable because it is also borrowed as mutable
 --> same.rs:8:23
  |
8 |     add_twice(&mut x, &x);
  |     --------- ------  ^^ immutable borrow occurs here
  |     |         |
  |     |         mutable borrow occurs here
  |     mutable borrow later used by call
```

In C, `restrict` is a promise that the programmer makes and nobody checks. In Rust, the same promise is checked on every call, so the compiler can use it on every function that takes a `&mut`.

The same rule catches the classic dangling-pointer bug. A reference into a `Vec` is invalid once the `Vec` grows, because the elements may move to a new allocation:

```text
error[E0502]: cannot borrow `v` as mutable because it is also borrowed as immutable
 --> nll.rs:4:5
  |
3 |     let first = &v[0];
  |                  - immutable borrow occurs here
4 |     v.push(4);
  |     ^^^^^^^^^ mutable borrow occurs here
5 |     println!("{first}");
  |                ----- immutable borrow later used here
```

The equivalent C program, with a pointer into an array that `realloc` moves, compiles and reads freed memory.

---

### Integer Overflow: Undefined, Checked, or Wrapping

---

The function `x + 1 > x` looks like it always returns true. It does not, for the largest value:

| Language, build | Generated code | Result for `INT_MAX` |
|---|---|---|
| C, gcc `-O2` | `movl $1, %eax` | 1 (true) |
| C, gcc `-O0` | Folded to `return 1` | 1 (true) |
| C, gcc `-O2 -fwrapv` | A real comparison | 0 (false) |
| Rust, debug | `incl %eax`, `jo` to a panic | Panics: `attempt to add with overflow` |
| Rust, release | `cmpl $2147483647, %edi`, `setne` | false |

In C, signed overflow is **undefined behaviour**. The compiler may assume it never happens, so `x + 1 > x` is always true and gcc replaces the function with `return 1`. It does this even at `-O0`: the dump with `-fdump-tree-original` shows that the front end folds the comparison before any optimisation pass. Because the addition no longer exists, **`-fsanitize=undefined` does not report anything either**. UBSan does catch the overflow in a function that really returns `x + 1`.

In Rust, overflow is **never undefined**. Debug builds check every arithmetic operation and panic. Release builds wrap in two's complement, and the compiler generates the correct comparison: the answer is false exactly when `x` is `i32::MAX`. When the intent is explicit, use `wrapping_add`, `checked_add`, `saturating_add` or `overflowing_add`, which behave the same in both builds.

---

### Generics: Where the Machine Code Goes

---

```rust
pub fn largest<T: PartialOrd + Copy>(items: &[T]) -> T { ... }

pub fn use_both(a: &[i32], b: &[f64]) -> (i32, f64) {
    (largest(a), largest(b))
}
```

The object file contains two separate functions, one for each type:

```text
T _RINvCs5VQqSSlNN5S_7generic7largestdEB2_     generic::largest::<f64>
T _RINvCs5VQqSSlNN5S_7generic7largestlEB2_     generic::largest::<i32>
```

This is **monomorphization**: each concrete type gets its own copy, optimised for that type. It is fast at run time, with no indirect calls, but it costs compile time and code size. The same library compiled *without* `use_both` contains **no** code for `largest` at all. The generic function is stored as MIR in the `.rmeta` file, and machine code is generated in the crate that uses it, for the types it uses.

The symbol names are also new. Since Rust 1.97, the stable compiler uses the **v0 mangling scheme** (`_R…`). It encodes generic arguments (`d` is `f64`, `l` is `i32`) so that debuggers and profilers can show `largest::<f64>`. The 1.75 compiler on the same machine produces the legacy C++-style names, `_ZN7generic7largest17h3cca1127a4cb60b2E`, with a hash in place of the type.

C has no equivalent. The choices are a macro, which repeats text, a `void *` interface like `qsort`, which costs an indirect call per comparison, or writing each version by hand.

---

### Size and Build Time

---

The same "print 49" program in both languages:

| Build | Size |
|---|---|
| C, gcc `-O2` | 15,968 bytes |
| C, gcc `-O2 -s` (stripped) | 14,472 bytes |
| Rust, `rustc -O` | 4,492,360 bytes |
| Rust, `-O -C strip=symbols` | 337,248 bytes |
| Rust, `opt-level=z`, `panic=abort`, fat LTO, 1 codegen unit, stripped | 282,784 bytes |

Most of the 4.5 MB is debug information for the standard library, removed by stripping. The remaining 300 KB is the part of `libstd` that the program really uses: formatted printing, the panic and unwinding machinery, and thread and stdio setup. The C program pays for the same features too, but inside `libc.so.6`, which is shared and not counted. In a larger program the fixed cost of `libstd` stops mattering. For a tiny embedded target, `#![no_std]` removes it entirely.

For build time, the compiler can report where it spends it (`-Z time-passes`, nightly). On a test program with 100 instantiations of the same generic function:

| Phase | Time |
|---|---|
| Parsing and macro expansion | 5 ms |
| Type checking | 27 ms |
| Translation of MIR to LLVM IR | 253 ms |
| LLVM optimisation | 1,073 ms |
| Linking | 465 ms |
| **Total** | **1.92 s** |

Type checking, including the borrow checker, is a small part of the time. The cost is in **generating and optimising code**, and it grows with each monomorphized copy: one instance compiles in 0.14 s, 100 instances in 1.9 s. This is why `cargo check`, which stops after the MIR checks, is much faster than `cargo build`, and why reducing generic instantiations speeds up a slow build more than anything else.

Two alternative backends are available as nightly components: **Cranelift** (`rustc-codegen-cranelift`), which generates less optimised code much faster for debug builds, and **`rustc_codegen_gcc`**, which uses GCC's backend for targets that LLVM does not support.

---

### Summary

---

| | C (gcc) | Rust (rustc) |
|---|---|---|
| Unit of compilation | Translation unit: one `.c` file plus pasted headers | Crate: all modules together |
| Sharing interfaces | Header text, parsed in every file | `.rmeta`: types and MIR, read once |
| Macros | Text substitution | Token trees, hygienic |
| Intermediate forms | GENERIC, GIMPLE, RTL | AST, HIR, THIR, MIR, LLVM IR |
| Aliasing knowledge | None, unless `restrict` is promised | `noalias` on every `&mut`, checked |
| Signed overflow | Undefined behaviour | Panic in debug, wrap in release |
| Generics | Macros or `void *` | Monomorphization where used |
| Standard library | Shared `libc.so` | `libstd` linked statically |
| Default linker on x86-64 Linux | `ld` (BFD) | `rust-lld`, through `cc` |

Neither language produces faster code in general: the same LLVM or GCC backend does most of the work. What differs is the information it receives. Rust gives the optimiser guarantees that C programmers can only promise, and it checks those guarantees before code generation. The price is paid in compile time, mostly by monomorphization, not by the borrow checker.

---

### References

---

[1] GCC Internals, "Passes and Files of the Compiler", "GENERIC", "GIMPLE", "RTL Representation". https://gcc.gnu.org/onlinedocs/gccint/ \
[2] Rust Compiler Development Guide, "Overview of the compiler", "The HIR", "The MIR", "Monomorphization", "Backend". https://rustc-dev-guide.rust-lang.org \
[3] The Rust Reference, "Behavior considered undefined", "Arithmetic and logical binary operators" (overflow). https://doc.rust-lang.org/reference/ \
[4] ISO/IEC 9899:2024 (C23), 6.5 "Expressions" (signed overflow), 6.7.4.2 "Restrict qualifier". \
[5] Rust RFC 2603, "Rust Symbol Name Mangling (v0)". https://rust-lang.github.io/rfcs/2603-rust-symbol-name-mangling-v0.html \
[6] System V Application Binary Interface, AMD64 Architecture Processor Supplement. https://gitlab.com/x86-psABIs/x86-64-ABI
