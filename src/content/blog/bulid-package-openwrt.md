---
title: 'Building Packages in OpenWrt: Feeds, Makefiles and Offline Builds'
description: 'How OpenWrt really builds a package: feeds and the scripts/feeds tool, the package Makefile, source download and hash checking, reproducible git tarballs, offline builds and local mirrors, the edit-compile loop with quilt and USE_SOURCE_DIR, and the errors you will meet.'
pubDate: 'Jun 30 2026'
updatedDate: 'Dec 22 2026'
heroImage: '../../assets/hero/router_build.jpg'
category: 'OpenWrt'
---

Adding your own software to an OpenWrt image looks like three commands: `feeds update`, `feeds install`, `make`. It stays that simple until the build machine has no internet access, a hash does not match, or a feed is reorganised and every path in your scripts breaks.

This post explains what the build system does at each step, so that those failures make sense. It covers feeds, the package Makefile, how sources are downloaded and checked, offline builds, and the daily edit-compile loop. Every behaviour described here was checked against the OpenWrt source: the `main` branch of 22 December 2026 and the 23.05, 24.10 and 25.12 release branches. [1]

---

### Buildroot, SDK or Vendor Tree?

---

Three different things are all called "the SDK", and the difference matters:

| Tree | What it contains | Use it to |
|---|---|---|
| **OpenWrt buildroot** (`git clone` of openwrt.git) | Everything: tools, toolchain, kernel, packages, images | Build complete firmware |
| **OpenWrt SDK** (`openwrt-sdk-*.tar.zst` from the download server) | A prebuilt toolchain and the headers and libraries of one release and target | Build packages that install on that release |
| **Vendor SDK** (QSDK, a MediaTek or Realtek SDK…) | Usually a modified buildroot, often several releases old | Build firmware for that vendor's chips |

Everything below applies to all three, because they share the same `include/*.mk` and `scripts/feeds`. Only the version of those files differs, and the details that change between versions are pointed out.

---

### Feeds

---

#### What a Feed Is

---

A feed is a directory tree of package Makefiles that lives outside `package/`. Feeds are listed in `feeds.conf`, or in `feeds.conf.default` if `feeds.conf` does not exist:

```text
src-git packages https://git.openwrt.org/feed/packages.git;openwrt-24.10
src-git luci https://git.openwrt.org/project/luci.git^4f1c0e3a
src-link myfeed /home/me/work/myfeed
```

| Type | Source | Typical use |
|---|---|---|
| `src-git` | Shallow clone, updated with `git pull` | Public feeds |
| `src-git-full` | Full clone | When you need the history |
| `src-link` | Symbolic link to a local directory | Your own feed during development |
| `src-cpy` | Copy of a local directory | A snapshot that must not change under the build |

After the URL, `;name` selects a **branch** and `^hash` pins a **commit**. [1] Pinning is what makes a build reproducible: `./scripts/feeds list -sf` prints the commit of each feed in exactly this format, ready to paste back into `feeds.conf`.

Use an absolute path with `src-link`. The link is created under `feeds/`, so a relative path is resolved from there, not from where you typed it.

---

#### Why Both `update` and `install`

---

```bash
./scripts/feeds update myfeed          # fetch the feed and index it
./scripts/feeds install -a -p myfeed   # make its packages visible to the build
```

The two steps do different things:

- **`update`** fetches the feed into `feeds/myfeed/` and scans it for package Makefiles up to **five directory levels deep**. The result is an index, `feeds/myfeed.index`. [1]
- **`install`** creates one symbolic link per source package in `package/feeds/myfeed/`. Only these links are seen by `make menuconfig` and by the build. `install` also follows `DEPENDS` and installs the packages that yours need from other feeds.

A package that exists in `feeds/` but not in `package/feeds/` is invisible. That is the usual reason why something "is not in menuconfig".

Two `install` details are useful in practice. A feed package with the same name as a package in `package/` is **not** installed unless you add `-f`, and `install` prints a warning that is easy to miss. And `./scripts/feeds uninstall` followed by `install` is the clean way to refresh the links after a feed changes.

---

#### Paths Inside a Feed Do Not Matter

---

A feed can be reorganised between versions, for example from a flat list into `libs/`, `services/` and `utils/`. This breaks nothing in OpenWrt itself, and it is worth understanding why.

`install` creates the links in `package/feeds/<feed>/` with **only the directory name** of each package, whatever its depth in the feed. And the build system defines a short alias for every package directory, so these three commands are the same: [1]

```bash
make package/feeds/myfeed/mylib/compile
make package/mylib/compile
make package/feeds/myfeed/libs/mylib/compile    # fails: no such target
```

The third form is the one that breaks after a reorganisation, and it never worked in the first place. Use `make package/<directory name>/compile` in scripts and documentation. What *can* break after a feed update is a stale link to a directory that moved. Run `./scripts/feeds install -a -p myfeed` again after every feed update.

The alias is the **directory** name, not the name of a binary package. A directory `libubox` builds `libubox`, `libblobmsg-json`, `jshn` and others, and `make package/jshn/compile` does not exist.

---

### The Package Makefile

---

#### A Complete Example

---

A daemon built with CMake, with a configuration file and a procd init script:

```make
include $(TOPDIR)/rules.mk

PKG_NAME:=mydaemon
PKG_VERSION:=1.2.3
PKG_RELEASE:=1

PKG_SOURCE:=$(PKG_NAME)-$(PKG_VERSION).tar.gz
PKG_SOURCE_URL:=https://example.com/mydaemon/releases/download/v$(PKG_VERSION)
PKG_HASH:=<sha256 of the tarball>

PKG_LICENSE:=GPL-2.0-only
PKG_LICENSE_FILES:=LICENSE
PKG_MAINTAINER:=Your Name <you@example.com>
PKG_INSTALL:=1

include $(INCLUDE_DIR)/package.mk
include $(INCLUDE_DIR)/cmake.mk

define Package/mydaemon
  SECTION:=net
  CATEGORY:=Network
  TITLE:=Example daemon
  DEPENDS:=+libubox +libubus +libuci
endef

define Package/mydaemon/description
  An example daemon that reads UCI and talks on ubus.
endef

define Package/mydaemon/conffiles
/etc/config/mydaemon
endef

define Package/mydaemon/install
	$(INSTALL_DIR) $(1)/usr/sbin $(1)/etc/init.d $(1)/etc/config
	$(INSTALL_BIN) $(PKG_INSTALL_DIR)/usr/sbin/mydaemon $(1)/usr/sbin/
	$(INSTALL_BIN) ./files/mydaemon.init $(1)/etc/init.d/mydaemon
	$(INSTALL_CONF) ./files/mydaemon.config $(1)/etc/config/mydaemon
endef

$(eval $(call BuildPackage,mydaemon))
```

The parts that cause most mistakes:

| Line | What it really means |
|---|---|
| `PKG_VERSION` | The upstream version, without a `v`. Put the `v` in the URL or in `PKG_SOURCE` if upstream uses it |
| `PKG_RELEASE` | Your revision of the packaging. Increase it whenever the Makefile, a patch or a file in `files/` changes, or devices will not see an upgrade |
| `PKG_INSTALL:=1` | Runs `make install` (here `cmake --install`) into `$(PKG_INSTALL_DIR)`, so `install` copies from a known layout instead of from the build directory |
| `conffiles` | Files that a package upgrade must not overwrite. Forget this and every upgrade resets the user's configuration |
| `$(1)` in `install` | The root of the package being assembled, not of the device |
| Tabs | Recipe lines inside `define … endef` that run commands need a tab, as in any Makefile |

`include $(INCLUDE_DIR)/cmake.mk` provides the configure and compile steps for CMake, and `meson.mk` does the same for Meson. Without either, `package.mk` runs `./configure` if the source has one, then `make`. For anything else, define `Build/Compile` yourself and use `$(TARGET_CC)`, `$(TARGET_CFLAGS)` and `$(TARGET_LDFLAGS)`.

---

#### Dependencies

---

| Syntax | Meaning |
|---|---|
| `DEPENDS:=+libfoo` | Selects `libfoo` and adds it as a runtime dependency |
| `DEPENDS:=libfoo` | Only visible if `libfoo` is already selected. Nothing is selected for you |
| `DEPENDS:=@TARGET_ath79` | Only available on that target |
| `DEPENDS:=+PACKAGE_mydaemon-tls:libmbedtls` | Pulls in `libmbedtls` only if the TLS variant is selected |
| `PKG_BUILD_DEPENDS:=foo/host` | Needed only at build time, here a host tool. Never installed on the device |

The build checks the result. If your binary links against a library that no `DEPENDS` provides, packaging stops with: [1]

```text
Package mydaemon is missing dependencies for the following libraries:
libssl.so.3
```

Fix it with the right `+` dependency. Do not work around it, because the same binary would fail to start on a device that does not have the library by chance.

---

#### Libraries: Headers for Other Packages

---

A library must also be installed into the **staging directory**, where other packages compile against it. That is `Build/InstallDev`:

```make
define Build/InstallDev
	$(INSTALL_DIR) $(1)/usr/include $(1)/usr/lib
	$(CP) $(PKG_INSTALL_DIR)/usr/include/mylib.h $(1)/usr/include/
	$(CP) $(PKG_INSTALL_DIR)/usr/lib/libmylib.so* $(1)/usr/lib/
endef
```

With CMake, `CMAKE_INSTALL:=1` does this for you, as in `package/libs/libubox`. A shared library should also set `ABI_VERSION` in its `Package` section. The build then adds the ABI version to the package name, and packages that link against it depend on that exact ABI. An incompatible library upgrade is then refused by the package manager instead of breaking binaries at run time.

---

#### The Init Script

---

```sh
#!/bin/sh /etc/rc.common

START=95
USE_PROCD=1

start_service() {
	procd_open_instance
	procd_set_param command /usr/sbin/mydaemon -f
	procd_set_param respawn
	procd_set_param stdout 1
	procd_set_param stderr 1
	procd_close_instance
}

service_triggers() {
	procd_add_reload_trigger "mydaemon"
}
```

Run the daemon in the **foreground** (`-f` here) and let procd supervise it. `respawn` restarts it if it crashes, and the reload trigger restarts it when `/etc/config/mydaemon` changes through UCI. A daemon that forks into the background hides its process from procd, and none of this works.

---

#### `y` or `m`

---

In `make menuconfig`, `<*>` (`y`) puts the package into the firmware image, and `<M>` (`m`) only builds the package file. Use `m` for anything you install by hand.

To keep the selection reproducible, store only your changes, not the whole `.config`:

```bash
./scripts/diffconfig.sh > myconfig        # save
cp myconfig .config && make defconfig     # restore on another machine
```

---

### How Sources Are Downloaded and Checked

---

#### Two Kinds of Source

---

**A release archive.** The Makefile names the file and its SHA-256:

```make
PKG_SOURCE:=$(PKG_NAME)-$(PKG_VERSION).tar.gz
PKG_SOURCE_URL:=https://example.com/mydaemon/releases/download/v$(PKG_VERSION)
PKG_HASH:=<sha256>
```

**A git commit.** There is no archive upstream, so OpenWrt creates one:

```make
PKG_SOURCE_PROTO:=git
PKG_SOURCE_URL:=https://example.com/mytool.git
PKG_SOURCE_DATE:=2026-11-27
PKG_SOURCE_VERSION:=184418767364cacbab01525b533a8717d5e117e1
PKG_MIRROR_HASH:=<sha256 of the archive that OpenWrt generates>
```

When `PKG_VERSION` is not set, the build derives it, and with it the name of the file in `dl/`: [1]

| Branch | Version | File in `dl/` |
|---|---|---|
| 23.05 | `2026-11-27-18441876` | `mytool-2026-11-27-18441876.tar.xz` |
| 24.10, 25.12, main | `2026.11.27~18441876` | `mytool-2026.11.27~18441876.tar.zst` |

The commit is shortened to 8 characters. The name is never `.tar.gz`, and it is not something you should build by hand, as the next part shows.

---

#### What Happens on `make`

---

For each source file, the download script first looks in `dl/`. If the file exists and its hash matches, nothing is downloaded. If it exists and the hash **does not match, the script deletes the file** and downloads it again. [1] On an offline machine, a file with a wrong hash is therefore not just rejected: it disappears.

Downloads are tried in this order:

1. Local mirrors: `CONFIG_LOCALMIRROR` in `.config` and the `DOWNLOAD_MIRROR` environment variable (several entries separated by `;`, `file://` allowed)
2. The URL in the Makefile
3. The OpenWrt source mirrors (`sources.cdn.openwrt.org` and others)

For git sources, the build first tries to download the finished archive from those mirrors. Only if that fails does it clone the repository and create the archive itself.

---

#### Git Archives Are Reproducible, If You Let OpenWrt Make Them

---

`PKG_MIRROR_HASH` is not "the hash of OpenWrt's copy" that you may replace with the hash of your own. It is the hash of an archive that anyone can recreate exactly, because the build system packs it in a fixed way: [1]

1. `git clone`, then `git checkout` of the commit
2. `git archive`, which applies the repository's `.gitattributes` (`export-ignore` and similar rules)
3. Submodules, if any, are added
4. On `main` only: file permissions are normalised (`chmod -R a=rX,u+w`)
5. `tar --sort=name --owner=0 --group=0 --numeric-owner`, with the time of every file set to the commit time
6. Piped into **OpenWrt's own** `zstd -T0 --ultra -20` (or `xz -7e` on 23.05)

I checked this with `libubox` from `main`, whose Makefile has `PKG_MIRROR_HASH:=b15dc54e…`. Following the six steps on a local clone:

| What | SHA-256 |
|---|---|
| Official archive from `sources.openwrt.org` | `b15dc54e…` |
| My archive, compressed with the host's zstd 1.5.5 | `a1d657d9…` |
| The same `.tar` before compression, both | identical |
| My archive, compressed with zstd 1.6.0, the version in `tools/zstd` | **`b15dc54e…`** |
| The same, but compressed from a file instead of a pipe | `7ddc58cf…` |

The tar content was identical from the start. Only the compressor differed: another zstd version produces other bytes, and compressing a file writes its size into the frame header, which a pipe does not. That is why a hand-made `tar czf` can never match, and why "update `PKG_MIRROR_HASH` to the hash of your tarball" is the wrong fix. It hides a mismatch that has a real cause, and the next person who downloads normally gets a hash error.

**The rule: let the OpenWrt tree create git archives**, on the same branch that will build them. Its `tools/` contain the exact compressor.

---

#### Fixing a Hash the Right Way

---

When you change `PKG_SOURCE_VERSION` or `PKG_VERSION` on purpose, let the build compute the new hash and write it into the Makefile:

```bash
make package/mytool/download V=s
make package/mytool/check FIXUP=1 V=s
```

`FIXUP=1` rewrites `PKG_HASH` or `PKG_MIRROR_HASH` in the Makefile. [1] Use it only after a change that you made. If the hash changes when you did not change the version, the source changed under you, and that deserves an investigation, not an update.

---

### Offline Builds

---

#### Prepare `dl/` With the Same Tree

---

The reliable method has no scripts of its own:

```bash
# On a machine with network access, same tree and same .config
make download -j8
./scripts/feeds list -sf > feeds.pinned    # record the feed commits
tar -cf dl.tar dl/
```

Copy `dl.tar` to the build machine and extract it at the root of the tree. Every file then has the right name and hash, including the git archives, because they were made by the same build system.

To share the sources between trees and machines, point all of them at one directory or server instead of copying `dl/` around:

```text
CONFIG_DOWNLOAD_FOLDER="/srv/openwrt-dl"
CONFIG_LOCALMIRROR="file:///srv/openwrt-dl;https://mirror.example.lan/openwrt-dl"
```

Both options appear in `menuconfig` under *Advanced configuration options (for developers)*.

---

#### A Git Repository Without Network Access

---

Sometimes the only copy of a source is a local git repository, for example a workspace synced with Google's `repo` tool for a vendor SDK. The build can still produce the correct archive, because it only needs a repository that contains the commit. Override the URL for **one** package:

```bash
make package/mytool/download V=s \
     PKG_SOURCE_URL=/work/sdk/.repo/projects/vendor/mytool.git
make package/mytool/check V=s
```

A variable on the make command line also reaches every sub-make, so never use this for more than one package per command. The `check` step confirms that the result matches `PKG_MIRROR_HASH`. Submodules still need their own network access or local URLs.

About the `repo` layout, since it is often misread:

| Path | Contents |
|---|---|
| `.repo/manifest.xml` | Which project goes to which path, at which revision |
| `.repo/project-objects/<name>.git` | Object store, shared by all checkouts of a project |
| `.repo/projects/<path>.git` | The git directory of one checkout, with its refs |
| `<path>/` in the workspace | The working tree |

Point the URL at `.repo/projects/<path>.git`: it is a complete git directory with refs and configuration, and it uses the shared object store. Check first that the commit is there:

```bash
git --git-dir=.repo/projects/vendor/mytool.git cat-file -e 18441876^{commit} && echo present
```

To only *look* at the source of that commit, use `git archive <commit> | tar -x -C /tmp/mytool`. Avoid `git checkout --work-tree=…` on the repo's git directory: it writes the index of the shared repository and can confuse the next `repo sync`.

---

### The Edit-Compile Loop

---

#### Building One Package

---

```bash
make package/mydaemon/clean
make package/mydaemon/compile -j1 V=s
```

`-j1 V=s` shows the real compiler error instead of a summary. Keep the default parallel build for full images, and use it here only when you need the error. With `BUILD_LOG=1`, the output of every step is also kept in `logs/package/…`, which helps when a full build fails overnight.

---

#### Your Own Source: `USE_SOURCE_DIR`

---

When you develop the software itself, do not commit, push and update a hash for every change. Build straight from your working copy:

```bash
make package/mydaemon/clean
make package/mydaemon/compile V=s USE_SOURCE_DIR=$HOME/src/mydaemon
```

The build directory becomes a symbolic link to your source, and nothing is downloaded. [1] The `clean` matters: without it, the old build directory from the archive stays in place.

For a git source, `CONFIG_SRC_TREE_OVERRIDE` does something similar permanently: put a link named `git-src` in the package directory, pointing to the `.git` directory of your clone.

---

#### Patches with quilt

---

For a third-party source, changes belong in `patches/`, not in the build directory, which is deleted by every `clean`:

```bash
make package/mydaemon/{clean,prepare} V=s QUILT=1
cd build_dir/target-*/mydaemon-1.2.3
quilt push -a                   # apply the existing patches
quilt new 100-fix-crash.patch
quilt edit src/main.c
cd - && make package/mydaemon/refresh V=s
```

`refresh` writes the patches back into `package/…/patches/` in the standard format. Increase `PKG_RELEASE` afterwards.

---

#### Where the Result Is

---

| What | Where |
|---|---|
| Packages from feeds | `bin/packages/<arch>/<feed>/` |
| Packages from `package/` | `bin/packages/<arch>/base/` |
| Kernel modules and target packages | `bin/targets/<target>/<subtarget>/packages/` |
| Firmware images | `bin/targets/<target>/<subtarget>/` |

The format depends on the branch. **24.10 and older build `.ipk` files for opkg. 25.12 and main build `.apk` files** for apk by default. [1] On the device:

```bash
opkg install /tmp/mydaemon_1.2.3-r1_aarch64_cortex-a53.ipk   # 24.10 and older
apk add --allow-untrusted /tmp/mydaemon-1.2.3-r1.apk          # 25.12 and newer
```

`--allow-untrusted` is needed because your build key is not one that the device trusts. For a fleet, add your public key to the image instead.

A package fits only the firmware it was built for: same release, same target, and for kernel modules **the same kernel build**. A kernel module from your tree will not load into an official image, even with the same version number.

---

### Troubleshooting

---

| Symptom | Likely cause |
|---|---|
| Package missing from `menuconfig` | `feeds install` not run, or a `DEPENDS` condition such as `@TARGET_…` is false |
| `WARNING: Not overriding core package` | A package with the same name exists in `package/`. Use `feeds install -f` if you mean it |
| `No rule to make target 'package/…/compile'` | Wrong name: use the directory name, not a path inside the feed or a binary package name |
| `Hash of the local file … does not match … - deleting download` | The file in `dl/` was made by hand, by another branch, or is corrupt. Recreate it with the build system |
| `Hash mismatch for file …` after a git download | The commit or its `.gitattributes` changed, or submodules differ. Check before you `FIXUP` |
| `missing dependencies for the following libraries` | A `+lib…` is missing from `DEPENDS` |
| Build works, binary fails on the device with "not found" | Wrong interpreter or library path: the binary was not built with the OpenWrt toolchain |
| Configuration reset after an upgrade | `conffiles` is missing |
| Device does not offer the new version | `PKG_RELEASE` was not increased |
| Everything broke after `feeds update` | Stale links. Run `feeds install -a -p <feed>` again, or `uninstall` then `install` |

---

### Summary

---

1. Know which tree you have: buildroot, OpenWrt SDK or vendor SDK. The commands are the same, the versions of the scripts are not.
2. `feeds update` indexes, `feeds install` makes packages visible. Pin feed commits with `^hash` for reproducible builds.
3. Address packages by directory name, `make package/<name>/compile`. Then a reorganised feed breaks nothing.
4. Declare every runtime library with `+` in `DEPENDS`, keep `conffiles` complete, and increase `PKG_RELEASE` for every packaging change.
5. Git archives in `dl/` are reproducible only with the build system's own recipe and compressor. Never repackage them by hand, and never replace a hash just to make a build pass.
6. For offline builds, run `make download` on the same tree and copy `dl/`, or use `CONFIG_DOWNLOAD_FOLDER` and `CONFIG_LOCALMIRROR`.
7. Develop with `USE_SOURCE_DIR` or `git-src`, and keep changes to other people's code in quilt patches.

---

### References

---

[1] OpenWrt source, branches `main` (22 December 2026), `openwrt-23.05`, `openwrt-24.10` and `openwrt-25.12`: `include/download.mk`, `include/package.mk`, `include/package-pack.mk`, `include/subdir.mk`, `include/unpack.mk`, `include/quilt.mk`, `rules.mk`, `scripts/feeds`, `scripts/download.pl`, `config/Config-build.in`, `config/Config-devel.in`, `tools/zstd/Makefile`, `package/libs/libubox/Makefile`. https://github.com/openwrt/openwrt \
[2] OpenWrt documentation, "Creating packages" and "Using the SDK". https://openwrt.org/docs/guide-developer/packages \
[3] OpenWrt documentation, "Working with patches" (quilt). https://openwrt.org/docs/guide-developer/toolchain/use-patches-with-buildsystem \
[4] Google, repo command reference. https://source.android.com/docs/setup/reference/repo
