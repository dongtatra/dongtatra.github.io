---
title: 'Linux Netfilter and Traffic Control: Where Packets Are Filtered, Translated and Shaped'
description: 'Netfilter and tc on one packet path: the exact order of XDP, tcpdump, tc and the netfilter hooks in Linux 7.x, hook priorities and verdicts, connection tracking and NAT, nftables and flowtables, writing a hook with the current kernel API, qdiscs, HTB and fq_codel, ingress shaping with IFB, and the pitfalls that make rules silently do nothing.'
pubDate: 'December 18 2025'
updatedDate: 'December 22 2026'
heroImage: '../../assets/hero/netfilter.jpg'
category: 'Linux Networking'
---

Linux has two subsystems that act on every packet. **Netfilter** decides what may pass and rewrites addresses: firewalling, connection tracking and NAT. **Traffic control** (tc) decides *when* a packet leaves and which one goes first: queues, shaping and prioritisation. Both are often configured on the same router, and most of the confusing failures come from the point where they meet.

This post follows one packet through both, in the order in which the kernel really runs them. Everything was checked against the source of Linux 7.4-rc (December 2026). The kernel module was compiled against the 7.0 headers, and the nftables and tc configurations were loaded and tested with real traffic. [1]

---

### The Packet Path

---

![The order of XDP, packet taps, tc, the netfilter hooks and the qdisc in the Linux packet path](../../assets/img/linux/netfilter-tc-datapath.svg)

**Receiving.** `__netif_receive_skb_core()` in `net/core/dev.c` runs these steps in order: [1]

| Step | What runs | Notes |
|---|---|---|
| 1 | XDP | Native XDP in the driver, generic XDP here. Earliest possible drop |
| 2 | Packet taps | `tcpdump` and every other `AF_PACKET` socket get their copy |
| 3 | tc ingress | `clsact` filters or tcx BPF programs |
| 4 | Netfilter `netdev` ingress | nftables `netdev` chains and flowtable lookups |
| 5 | VLAN, then `rx_handler` | Bridge, bonding, macvlan take the packet here |
| 6 | `ip_rcv()` | `PREROUTING`, routing, then `INPUT` or `FORWARD` |

**Transmitting.** After `POSTROUTING`, `__dev_queue_xmit()` runs the netfilter `netdev` egress hook, then **tc egress**, then puts the packet into the **root qdisc**. Only when the qdisc releases it does `xmit_one()` hand a copy to the taps and the packet to the driver. [1]

This order explains several things that look like bugs:

- **tcpdump shows received packets that your firewall drops.** The taps run before tc and before every netfilter hook. A capture proves that a packet arrived, not that it was accepted.
- **tcpdump does not show sent packets that tc or a qdisc dropped.** On the way out, the taps come after the qdisc. Use `tc -s qdisc` for those drops.
- **tc ingress knows nothing about connections.** It runs before connection tracking, so a tc ingress filter cannot match "established". To use connection state there, use `act_ct` or restore a mark saved earlier with `act_connmark` or `act_ctinfo`.
- **Marks set by nftables are visible to tc egress, not to tc ingress.** `FORWARD` and `POSTROUTING` run before tc egress on the same packet. On ingress, tc runs first.

---

### Netfilter

---

#### Families and Hooks

---

A hook is a point in the path where functions can be registered. Which hooks exist depends on the protocol family:

| Family | nftables name | Hooks |
|---|---|---|
| IPv4, IPv6 | `ip`, `ip6` | `prerouting`, `input`, `forward`, `output`, `postrouting` |
| Both at once | `inet` | The same five, plus `ingress` |
| Device | `netdev` | `ingress`, `egress`, per interface |
| Bridge | `bridge` | The five hooks, for frames that the bridge forwards |
| ARP | `arp` | `input`, `output` |

The kernel enumerations are in `include/uapi/linux/netfilter.h`:

```c
enum nf_inet_hooks {
	NF_INET_PRE_ROUTING,
	NF_INET_LOCAL_IN,
	NF_INET_FORWARD,
	NF_INET_LOCAL_OUT,
	NF_INET_POST_ROUTING,
	NF_INET_NUMHOOKS,
	NF_INET_INGRESS = NF_INET_NUMHOOKS,
};
```

The IPv4 code calls them with `NF_HOOK()` in four places: `ip_rcv()` for `PREROUTING`, `ip_local_deliver()` for `INPUT`, `ip_forward()` for `FORWARD`, and `ip_output()` for `POSTROUTING`. `LOCAL_OUT` is called in `__ip_local_out()`.

`inet` is the family to use for a firewall today: one table handles IPv4 and IPv6, so you cannot forget one of them.

---

#### Priorities

---

Several functions can sit on the same hook. They run in ascending order of priority, and the kernel's own users have fixed values: [1]

| Priority | Kernel name | nftables keyword | What runs there |
|---|---|---|---|
| −400 | `NF_IP_PRI_CONNTRACK_DEFRAG` | | Reassembly of fragments for conntrack |
| −300 | `NF_IP_PRI_RAW` | `raw` | Before conntrack: `notrack`, tracing |
| −200 | `NF_IP_PRI_CONNTRACK` | | Connection tracking looks up or creates the entry |
| −150 | `NF_IP_PRI_MANGLE` | `mangle` | Changing marks, TTL, DSCP |
| −100 | `NF_IP_PRI_NAT_DST` | `dstnat` | Destination NAT |
| 0 | `NF_IP_PRI_FILTER` | `filter` | Filtering |
| 50 | `NF_IP_PRI_SECURITY` | `security` | SELinux labels |
| 100 | `NF_IP_PRI_NAT_SRC` | `srcnat` | Source NAT, masquerade |
| `INT_MAX` | `NF_IP_PRI_CONNTRACK_CONFIRM` | | The connection is confirmed, at the very end |

The numbers explain behaviour. A `raw` chain runs before conntrack, so `notrack` works there and nowhere else. A `filter` chain in `prerouting` already sees the destination *after* DNAT. And nftables lets you write `priority filter + 10` or `priority raw - 1` to place a chain exactly between two others.

---

#### Verdicts

---

```c
#define NF_DROP   0
#define NF_ACCEPT 1
#define NF_STOLEN 2
#define NF_QUEUE  3
#define NF_REPEAT 4
#define NF_STOP   5	/* Deprecated, for userspace nf_queue compatibility. */
```

The rule that surprises most people is in `nf_hook_slow()`: **ACCEPT means "continue with the next function on this hook", and DROP is final.** [1] In nftables terms, `accept` ends *one* base chain. If another table has a chain on the same hook with a higher priority, the packet still has to pass it, and that chain can drop it.

`NF_STOLEN` means that the function took ownership of the packet and the stack must not touch it again. `NF_QUEUE` passes the packet to a userspace program through `nfnetlink_queue`, which is how intrusion prevention systems inspect packets.

---

#### Connection Tracking and NAT

---

Conntrack gives every packet one of these states:

| State | Meaning |
|---|---|
| `new` | First packet of a connection that conntrack has not seen yet |
| `established` | Packets were seen in both directions |
| `related` | A new connection that belongs to an existing one: an ICMP error, an FTP data channel |
| `invalid` | Cannot be associated: a TCP segment outside the window, a broken header |
| `untracked` | Excluded with `notrack` in a `raw` chain |

Two implementation details matter for every ruleset:

1. **The entry is created at −200 but confirmed only at the end of `POSTROUTING` or `INPUT`.** If a later chain drops the first packet, the connection never exists.
2. **NAT rules see only the first packet of a connection.** The NAT chains decide once, the mapping is stored in the conntrack entry, and every later packet is translated without passing through the NAT rules. A NAT rule added for an existing connection does nothing until that connection ends. `conntrack -D` removes the entry and forces a new decision.

Useful commands: `conntrack -L` lists the table, `conntrack -E` prints events as they happen, and `sysctl net.netfilter.nf_conntrack_count` and `nf_conntrack_max` tell you how full it is. A full table drops new connections, with the message `nf_conntrack: table full, dropping packet` in the kernel log.

---

#### An nftables Router

---

A home router with a LAN on `lan0`, the internet on `wan0`, one port forward, and a flowtable for established traffic:

```text
table inet fw {
	flowtable ft {
		hook ingress priority filter
		devices = { lan0, wan0 }
	}

	chain input {
		type filter hook input priority filter; policy drop;
		ct state vmap { established : accept, related : accept, invalid : drop }
		iif "lo" accept
		iifname "lan0" accept
		meta l4proto { icmp, ipv6-icmp } accept
	}

	chain forward {
		type filter hook forward priority filter; policy drop;
		meta l4proto { tcp, udp } flow add @ft
		ct state vmap { established : accept, related : accept, invalid : drop }
		iifname "lan0" oifname "wan0" accept
		iifname "wan0" oifname "lan0" ct status dnat accept
	}
}

table ip nat {
	chain prerouting {
		type nat hook prerouting priority dstnat;
		iifname "wan0" tcp dport 8443 dnat to 192.168.1.10:443
	}

	chain postrouting {
		type nat hook postrouting priority srcnat;
		oifname "wan0" masquerade
	}
}
```

Points worth noticing:

- **`ct state vmap`** handles the three common states in one hash lookup instead of three rules.
- **ICMPv6 is accepted in `input`.** Without it, IPv6 neighbour discovery fails and the router loses IPv6 connectivity a few minutes later.
- **`ct status dnat`** accepts exactly the connections that the port forward created, so the forward chain does not need to repeat the address and port.
- **`flow add @ft` comes first** in the forward chain. A first version I wrote put it after the `established` rule, where it is never reached, because `accept` ends the chain. The kernel checks the conditions itself: TCP must be established, without FIN or RST, and connections with a helper such as FTP are never offloaded. [1]

---

#### Flowtables: the Fast Path and What It Skips

---

When a packet matches a flowtable entry at the ingress hook, it is sent directly to the output device. It skips `PREROUTING`, routing, `FORWARD` and `POSTROUTING`. [2] On a small router, this can double the forwarding rate.

What you lose follows from the figure: **every rule in those chains stops seeing the connection**. Counters stop counting, and a `meta mark set` or `meta priority set` in `postrouting` no longer marks the packets. What you keep is tc: the packets still go through tc egress and the root qdisc. **If you use a flowtable, classify traffic for tc with tc filters on the egress device, not with marks in nftables.**

With `flags offload` in the flowtable and a capable NIC or switch, the flow is programmed into hardware and the CPU no longer sees the packets at all, so even tc does not see them.

---

#### Writing a Hook in a Kernel Module

---

The hook API changed several times. Code written for Linux 4.12 or older, with `nf_register_hook()`, an `.owner` field and a hook function that takes `hooknum`, `in`, `out` and `okfn`, does not compile anymore. This is the current form, which I compiled against the 7.0 headers:

```c
// SPDX-License-Identifier: GPL-2.0
#include <linux/module.h>
#include <linux/netfilter.h>
#include <linux/netfilter_ipv4.h>
#include <linux/ip.h>
#include <net/net_namespace.h>

static unsigned int demo_hook(void *priv, struct sk_buff *skb,
			      const struct nf_hook_state *state)
{
	const struct iphdr *iph = ip_hdr(skb);

	net_info_ratelimited("nf_demo: in=%s %pI4 -> %pI4 proto=%u len=%u\n",
			     state->in ? state->in->name : "-",
			     &iph->saddr, &iph->daddr, iph->protocol, skb->len);
	return NF_ACCEPT;
}

static const struct nf_hook_ops demo_ops = {
	.hook		= demo_hook,
	.pf		= NFPROTO_IPV4,
	.hooknum	= NF_INET_LOCAL_IN,
	.priority	= NF_IP_PRI_FILTER + 1,
};

static int __net_init demo_net_init(struct net *net)
{
	return nf_register_net_hook(net, &demo_ops);
}

static void __net_exit demo_net_exit(struct net *net)
{
	nf_unregister_net_hook(net, &demo_ops);
}

static struct pernet_operations demo_net_ops = {
	.init = demo_net_init,
	.exit = demo_net_exit,
};

static int __init demo_init(void)
{
	return register_pernet_subsys(&demo_net_ops);
}

static void __exit demo_exit(void)
{
	unregister_pernet_subsys(&demo_net_ops);
}

module_init(demo_init);
module_exit(demo_exit);
MODULE_LICENSE("GPL");
MODULE_DESCRIPTION("Log IPv4 packets at NF_INET_LOCAL_IN");
```

What changed, and why:

| Then | Now | Reason |
|---|---|---|
| `nf_register_hook(ops)` | `nf_register_net_hook(net, ops)` | Hooks belong to a **network namespace**. Registering through `pernet_operations` also covers containers created later |
| `hook(hooknum, skb, in, out, okfn)` | `hook(priv, skb, state)` | Everything is in `struct nf_hook_state`: hook, family, devices, socket, namespace |
| `.owner = THIS_MODULE` | Removed | Module references are handled by the registration |
| `NF_STOP` | Deprecated | Kept only for userspace compatibility |

Rules for the hook function itself:

- It runs in **softirq context** for received packets. It must not sleep or allocate with `GFP_KERNEL`.
- The IP header is linear at `INPUT`, but a TCP or UDP header may not be. Read it with `skb_header_pointer()`, never by casting a pointer.
- Log with a ratelimited function. A `printk` for every packet can make the machine unusable at line rate.
- Use a valid licence string such as `"GPL"`. A string the kernel does not know, such as `"GPLv3"`, taints the kernel and hides GPL-only symbols from the module.

---

### Traffic Control

---

#### Qdiscs, Classes, Filters and Actions

---

| Object | Role | Examples |
|---|---|---|
| **qdisc** | A queue with an algorithm, attached to a device | `fq_codel`, `cake`, `fq`, `htb`, `mq` |
| **class** | A subdivision inside a classful qdisc, with its own rate | HTB classes |
| **filter** | Chooses the class for a packet | `fw`, `flower`, `u32`, `bpf`, `matchall` |
| **action** | Acts on a matched packet | `police`, `mirred`, `ct`, `connmark`, `skbedit` |

Shaping only works on **egress**, because only there does the kernel control when a packet leaves. On ingress the packet has already arrived. You can drop it (policing) or redirect it to an IFB device and shape it there.

The default qdisc compiled into the kernel is `pfifo_fast`. [1] Most distributions change it to `fq_codel` with `net.core.default_qdisc`, and a multi-queue NIC gets an `mq` root with one default qdisc per hardware queue. Check what you really have with `tc qdisc show dev <dev>`.

---

#### Shaping Upload on a Router: HTB with fq_codel

---

The idea: shape slightly **below** the speed of the line, so that the queue builds up in your router, where fq_codel keeps it short, instead of in the modem, where it is long and unmanaged.

![The HTB tree of the example and how packets are classified](../../assets/img/linux/tc-htb-tree.svg)

```bash
DEV=wan0
tc qdisc replace dev $DEV root handle 1: htb default 30 r2q 100
tc class add dev $DEV parent 1:  classid 1:1  htb rate 95mbit ceil 95mbit
tc class add dev $DEV parent 1:1 classid 1:10 htb rate 20mbit ceil 95mbit prio 0
tc class add dev $DEV parent 1:1 classid 1:20 htb rate 50mbit ceil 95mbit prio 1
tc class add dev $DEV parent 1:1 classid 1:30 htb rate 25mbit ceil 95mbit prio 2
tc qdisc add dev $DEV parent 1:10 handle 10: fq_codel
tc qdisc add dev $DEV parent 1:20 handle 20: fq_codel
tc qdisc add dev $DEV parent 1:30 handle 30: fq_codel
tc filter add dev $DEV parent 1: protocol all prio 1 handle 0x20 fw classid 1:20
```

Every class is guaranteed its `rate` and may borrow up to `ceil` when the others are idle. A lower `prio` gets spare bandwidth first.

The classification comes from nftables, with a chain in `postrouting`, which runs before tc egress:

```text
table inet qos {
	chain classify {
		type filter hook postrouting priority mangle;
		oifname "wan0" udp dport { 3478-3497, 5060 } meta priority set 1:10
		oifname "wan0" tcp dport 22 meta priority set 1:10
		oifname "wan0" meta length > 1200 meta mark set 0x20
	}
}
```

There are two different mechanisms here. HTB first looks at `skb->priority`: if it equals a class id, the packet goes straight to that class, and no filter is needed. Otherwise the filters run, and the `fw` filter matches the packet mark. [1] I tested the whole setup with traffic sent through `wan0`:

| Traffic | Expected class | Result |
|---|---|---|
| 3 UDP packets to port 5060, 1 TCP SYN to port 22 | 1:10 | 4 packets |
| 2 pings of 1400 bytes (mark 0x20) | 1:20 | 2 packets, 2884 bytes |
| Small pings and everything else | 1:30 (default) | 10 packets |
| Unclassified | Direct queue | 0 packets |

Two details of the syntax: **tc handles are hexadecimal**, so `default 30` means class `1:0x30`, which is the class written `1:30`. And **`mbit` is megabits, but `mbps` is megabytes** per second. Writing `95mbps` asks for 760 Mbit/s.

---

#### The HTB Default Class

---

Without a valid `default`, HTB does not drop unclassified packets and does not put them in a class. It sends them to a **direct queue that is not shaped at all**. [1] The result looks fine in a speed test, because nothing is limited.

I checked this with an HTB root without `default` and one 1 Mbit/s class:

```text
qdisc htb 1: root refcnt 13 r2q 100 default 0 direct_packets_stat 10 direct_qlen 1000
class htb 1:1 root prio 0 rate 1Mbit ceil 1Mbit burst 1600b cburst 1600b
 Sent 0 bytes 0 pkt (dropped 0, overlimits 0 requeues 0)
```

All 10 packets bypassed the class. **`direct_packets_stat` should stay at 0** on a working shaper.

`r2q 100` removes the warning `quantum of class … is big`. HTB derives each class's quantum from its rate divided by `r2q`, which defaults to 10, and at these rates that gives quanta above the 200,000-byte limit.

---

#### Shaping Download: IFB and cake

---

Download traffic arrives on `wan0` ingress, where it cannot be shaped. The standard solution redirects it to an Intermediate Functional Block device and shapes it on that device's egress:

```bash
ip link add ifb0 type ifb
ip link set ifb0 up
tc qdisc add dev wan0 handle ffff: ingress
tc filter add dev wan0 parent ffff: protocol all matchall action mirred egress redirect dev ifb0
tc qdisc add dev ifb0 root cake bandwidth 300mbit besteffort ingress
```

The `ingress` keyword tells cake that it shapes traffic after the bottleneck. It then counts dropped packets against the limit too, which keeps the rate stable. This works because TCP reacts to the delay and the drops you add: the sender slows down. It only works if your limit is **below** what the provider delivers, so that the queue forms in your router.

`cake` alone can replace the whole HTB setup above for most homes. It has shaping, fair queueing between flows and between hosts, and per-tin priorities from DSCP in one qdisc.

---

### Debugging

---

| Question | Tool |
|---|---|
| Which rule decided? | `nft monitor trace`, after a rule with `meta nftrace set 1` |
| Is the connection tracked, and how? | `conntrack -L`, `conntrack -E` |
| Did tc or a qdisc drop it? | `tc -s qdisc show dev <dev>`, `tc -s class show dev <dev>` |
| Why did the kernel drop it? | `perf record -e skb:kfree_skb`, `pwru`, or `dropwatch`. Since Linux 5.17 the tracepoint gives a drop reason |
| Did it arrive at all? | `tcpdump`, keeping in mind where the taps are |

To trace one host without tracing everything, add a chain that runs before all the others:

```bash
nft add table inet debug
nft add chain inet debug trace_pre '{ type filter hook prerouting priority raw - 1; }'
nft add rule inet debug trace_pre ip saddr 192.168.1.50 meta nftrace set 1
nft monitor trace
```

Every chain and rule that the packet passes is then printed, with the verdict. Delete the table afterwards with `nft delete table inet debug`.

---

### Pitfalls

---

| Symptom | Cause |
|---|---|
| tcpdump shows the packet, but it never reaches the application | The taps run before the firewall. Trace it |
| A rule with `accept` does not help | Another base chain on the same hook, at a later priority, drops it |
| A new NAT rule has no effect | Existing connections keep their mapping. `conntrack -D`, or wait |
| New connections fail under load | The conntrack table is full. Check `nf_conntrack_count` |
| IPv6 breaks a few minutes after a firewall change | ICMPv6 is blocked, so neighbour discovery fails |
| QoS marks stop working after enabling offload | Flowtable packets skip `FORWARD` and `POSTROUTING`. Classify in tc |
| Shaping has no effect | No valid HTB `default`: see `direct_packets_stat` |
| The shaper is far too fast | `mbps` instead of `mbit` |
| Shaping works but latency stays high | The limit is above the real line rate, so the queue still forms in the modem |
| A tc ingress filter cannot match connection state | tc ingress runs before conntrack. Use `act_ct` or `act_ctinfo` |

---

### Summary

---

1. On receive: XDP, taps, tc ingress, netdev ingress, bridge, then the IP hooks. On transmit: the IP hooks, netdev egress, tc egress, the qdisc, then the taps.
2. Netfilter functions run in priority order. ACCEPT continues to the next function on the hook, and DROP ends everything.
3. Conntrack creates entries at −200 and confirms them at the end. NAT decides once, on the first packet.
4. Use `inet` tables, `ct state vmap`, and a flowtable for forwarding, but remember what the flowtable skips.
5. Kernel hooks use `nf_register_net_hook()`, per network namespace, with `struct nf_hook_state`.
6. Shape on egress, slightly below the line rate, with fq_codel or cake at the leaves. Shape download through IFB.
7. Check HTB with `direct_packets_stat`, write rates in `mbit`, and classify in tc when a flowtable is in use.

---

### References

---

[1] Linux source, 7.4-rc (December 2026): `net/core/dev.c` (`__netif_receive_skb_core`, `__dev_queue_xmit`, `xmit_one`), `net/netfilter/core.c` (`nf_hook_slow`), `net/netfilter/nft_flow_offload.c`, `net/ipv4/ip_input.c`, `ip_forward.c`, `ip_output.c`, `include/linux/netfilter.h`, `include/uapi/linux/netfilter.h`, `include/uapi/linux/netfilter_ipv4.h`, `net/sched/sch_htb.c`, `net/sched/sch_generic.c`. https://git.kernel.org/pub/scm/linux/kernel/git/torvalds/linux.git \
[2] Linux kernel documentation, "Netfilter's flowtable infrastructure". https://docs.kernel.org/networking/nf_flowtable.html \
[3] nftables wiki. https://wiki.nftables.org \
[4] `tc(8)`, `tc-htb(8)`, `tc-fq_codel(8)`, `tc-cake(8)` manual pages, iproute2. https://man7.org/linux/man-pages/man8/tc.8.html \
[5] T. Høiland-Jørgensen et al., RFC 8290, "The Flow Queue CoDel Packet Scheduler and Active Queue Management Algorithm," 2018. https://www.rfc-editor.org/rfc/rfc8290
