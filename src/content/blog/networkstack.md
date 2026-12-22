---
title: 'The Linux Network Stack, Traced'
description: 'How a packet moves through Linux 7.0, from the NIC interrupt to recvfrom() and from sendto() to the driver ring, recorded with ftrace: NAPI and the NET_RX softirq, GRO, sk_buff, the IP and UDP receive paths, TCP header prediction, sockets and buffers, offloads, RSS and RPS, drop reasons, ss and nstat, routing and neighbours, namespaces, and which sysctls are worth changing. Every path and number measured.'
pubDate: 'Jun 14 2026'
updatedDate: 'December 22 2026'
heroImage: '../../assets/hero/netstack.jpg'
category: 'Linux Networking'
---

Most descriptions of the Linux network stack are lists of function names copied from older descriptions. This post takes a different approach: I sent real packets and **recorded the functions the kernel actually ran**, with ftrace's `function_graph` tracer. Every call chain, structure size, default value and counter below was measured on Linux 7.0 (Ubuntu's `7.0.0-44-generic`):

| Test | Setup |
|---|---|
| Receive and transmit through a NIC driver | QEMU/KVM guest with a virtio-net card, 2 CPUs |
| TCP, drops, offloads | Two network namespaces joined by a veth pair, inside the same guest, with 10 ms of `netem` delay in each direction |
| Structure sizes | The kernel's BTF type information, `/sys/kernel/btf/vmlinux` |
| Source references | The mainline tree of 21 December 2026 (7.4-rc) |

Netfilter and traffic control are covered in depth in a separate post, [Netfilter and Traffic Control](/blog/linux-netfilter-and-traffic-control/). Here they appear only where a packet passes through them.

---

### One Datagram, Both Directions

---

![The receive and transmit paths of one UDP datagram through Linux 7.0, recorded with ftrace](../../assets/img/linux/netstack-path.svg)

To record the receive path, a UDP socket in the guest waited on port 5000 while the host sent datagrams to it. Tracing was switched on just before `recvfrom()`, with the graph rooted at the two entry points of receive processing: the interrupt handler and the softirq. The trace below is trimmed to the functions in the figure:

```text
 0)               |  vring_interrupt() {
 0)               |    skb_recv_done() {
 0)               |      __napi_schedule() {
 0)   0.601 us    |        __raise_softirq_irqoff();
 0)   2.926 us    |      }
 0)   8.366 us    |    }
 0) + 14.327 us   |  }
 0)               |  net_rx_action() {
 0)               |    __napi_poll() {
 0)               |      virtnet_poll() {
 0)   1.162 us    |        free_old_xmit();
 0)               |        receive_buf() {
 0)               |          receive_mergeable() {
 0)   3.807 us    |            page_to_skb();
 0)   7.534 us    |          }
 0)               |          gro_receive_skb() {
 0)               |            dev_gro_receive() {
 0)               |              inet_gro_receive() {
 0)   1.362 us    |                udp4_gro_receive();
 ...
 0)               |        napi_complete_done() {
 0)               |          netif_receive_skb_list_internal() {
 0)               |            __netif_receive_skb_list_core() {
 0)               |              ip_list_rcv() {
 0)               |                ip_sublist_rcv() {
 0)               |                  ip_rcv_finish_core() {
 0)   4.779 us    |                    ip_route_input_noref();
 0)   6.824 us    |                  }
 0)               |                  ip_local_deliver() {
 0)               |                    ip_local_deliver_finish() {
 0)               |                      ip_protocol_deliver_rcu() {
 0)               |                        udp_rcv() {
 0)               |                          __udp4_lib_rcv() {
 0)               |                            udp_unicast_rcv_skb() {
 0)               |                              udp_queue_rcv_skb() {
 0)               |                                __udp_enqueue_schedule_skb() {
 0) + 13.265 us   |                                  sock_def_readable();
 ...
 0) + 83.908 us   |  }
```

The times include the cost of tracing every call, so read them as relative, not absolute. The order is what matters.

---

#### 1. The Interrupt Does Almost Nothing

---

The device raises an MSI-X interrupt for its receive queue (`virtio0-input.0` in `/proc/interrupts`). The handler, `vring_interrupt()`, calls the driver's callback, which calls `__napi_schedule()`. That function puts the queue's `napi_struct` on this CPU's poll list, raises `NET_RX_SOFTIRQ` and returns. The driver also stops the device from interrupting again for this queue. In the trace this took 14 µs, most of it tracing overhead, and the packet has not been touched yet.

---

#### 2. NAPI: The Softirq Polls the Driver

---

`net_rx_action()` runs as a softirq on the same CPU. It calls each scheduled NAPI instance's `poll` function, here `virtnet_poll()`, which takes packets off the receive ring, builds an `sk_buff` around each one and passes it to GRO. Two limits keep one busy NIC from taking over a CPU:

| Limit | Default (measured) | Meaning |
|---|---|---|
| `napi_struct.weight` (`net.core.dev_weight`) | 64 | Packets one `poll()` call may process |
| `net.core.netdev_budget` | 300 | Packets per `net_rx_action()` run, across all NAPI instances |
| `net.core.netdev_budget_usecs` | 2000 | Time per `net_rx_action()` run, in microseconds |

If the poll function processes fewer packets than its weight, the queue is empty. The driver calls `napi_complete_done()`, which flushes GRO, delivers the packets and re-enables the interrupt. If it uses the full weight, it stays on the poll list and runs again. If the whole budget runs out, the rest waits for the next softirq run, possibly in the `ksoftirqd/N` thread. The third column of `/proc/net/softnet_stat` (`time_squeeze`) counts how often that happened.

Notice also `free_old_xmit()` at the start of the poll. virtio-net reclaims finished **transmit** descriptors in the receive poll, which is common in drivers: the sent skbs are freed here, long after `sendto()` returned.

Two newer options change where this work runs:

- **Threaded NAPI** (`echo 1 > /sys/class/net/eth0/threaded`) runs each poll function in its own kernel thread, which the scheduler can place and prioritise like any other thread.
- **Busy polling** (`net.core.busy_poll`, `SO_BUSY_POLL`) lets a process that waits for data call the driver's poll function itself, which saves the interrupt and the wake-up latency at the cost of CPU time.

---

#### 3. GRO and the List Receive Path

---

**GRO** (Generic Receive Offload) merges consecutive segments of the same flow into one large skb before the protocol layers see them. One 64 KiB skb costs the IP and TCP code the same as one 1500-byte packet. Here `dev_gro_receive()` and `udp4_gro_receive()` looked at the datagram, found nothing to merge it with, and held it until `napi_complete_done()` flushed the list.

The packets then go up **as a list**: `netif_receive_skb_list_internal()`, `ip_list_rcv()`, `ip_sublist_rcv()`. Batching keeps the instruction cache warm. `__netif_receive_skb_core()`, where packet taps (`tcpdump`), tc ingress and the protocol handlers are called, is inlined in this build, so it does not appear in the trace.

---

#### 4. IP and UDP

---

`ip_rcv_finish_core()` calls `ip_route_input_noref()`, which decides whether the packet is for this host. A local packet continues to `ip_local_deliver()` and the netfilter INPUT hook. A packet to forward goes to `ip_forward()` and the FORWARD hook. The PREROUTING hook runs before the routing lookup, in `ip_sublist_rcv()`.

`__udp4_lib_rcv()` looks up the socket by address and port. `__udp_enqueue_schedule_skb()` checks the socket's receive buffer, adds the skb to the queue and calls `sock_def_readable()`, which wakes the process blocked in `recvfrom()`. The process then runs in its own context, copies the data to user space and frees the skb.

---

#### Transmit

---

Sending one datagram from the guest gave this trace, rooted at `udp_sendmsg()`:

```text
 0)               |  udp_sendmsg() {
 0)   2.735 us    |    ip_make_skb();
 0)               |    udp_send_skb() {
 0)               |      ip_send_skb() {
 0)               |        __ip_local_out() {
 0)   0.541 us    |          nf_hook_slow();
 0)   1.683 us    |        }
 0)               |        ip_output() {
 0)   0.521 us    |          nf_hook_slow();
 0)               |          ip_finish_output() {
 0)               |            ip_finish_output2() {
 0)               |              __dev_queue_xmit() {
 0)               |                sch_direct_xmit() {
 0)   0.712 us    |                  validate_xmit_skb();
 0)               |                  dev_hard_start_xmit() {
 0)               |                    start_xmit() {
 0)               |                      xmit_skb() {
 0)   0.671 us    |                        virtqueue_add_outbuf();
 0)   1.994 us    |                      }
 0)   0.501 us    |                      virtqueue_kick_prepare();
 0)   4.508 us    |                    }
 ...
 0) + 24.817 us   |  }
```

The transmit path runs entirely in the context of the process that called `sendto()`:

- **Building the skb.** `ip_make_skb()` copies the data from user space into a new skb. The route was already cached on the connected socket, so `ip_route_output_flow()` does not appear.
- **Netfilter.** The two `nf_hook_slow()` calls are the OUTPUT and POSTROUTING hooks. They run because the guest had nftables loaded.
- **The neighbour layer.** `ip_finish_output2()` adds the Ethernet header from the neighbour cache, the ARP entry for the gateway. If no entry exists, the packet waits in the neighbour queue while ARP resolves the address.
- **The qdisc.** `__dev_queue_xmit()` runs tc egress and the qdisc. The queue was empty, so `sch_direct_xmit()` sent the packet straight through without queuing it.
- **The driver.** `validate_xmit_skb()` performs software segmentation and checksumming for anything the device cannot do itself. Then the driver's `ndo_start_xmit()` (`start_xmit()` in virtio-net) puts a descriptor on the ring and notifies the device.

`sendto()` returns when the packet is on the ring, not when it is on the wire.

---

#### The Same Datagram over veth

---

Between two namespaces on a veth pair there is no interrupt. I traced one datagram from namespace `a` to `b`, rooted at `udp_sendmsg()`:

```text
  4)               |                __dev_queue_xmit() {
  4)   1.102 us    |                  validate_xmit_skb();
  4)               |                  dev_hard_start_xmit() {
  4)               |                    veth_xmit [veth]() {
  4)   1.433 us    |                      __dev_forward_skb();
  4)               |                      __netif_rx() {
  4)   0.481 us    |                        enqueue_to_backlog();
  4)   1.173 us    |                      }
  4)   4.298 us    |                    }
  4)   5.260 us    |                  }
  4)               |                  __local_bh_enable_ip() {
  4)               |                    handle_softirqs() {
  4)               |                      net_rx_action() {
  4)               |                        __napi_poll() {
  4)               |                          process_backlog() {
  4)               |                            __netif_receive_skb() {
  ...                                              ip_rcv() ... udp_rcv() ... sock_def_readable()
```

`veth_xmit()` hands the skb to the peer device with `__netif_rx()`, which puts it on this CPU's **backlog queue**. When `__dev_queue_xmit()` re-enables bottom halves, the pending softirq runs immediately, still inside the sender's system call. The backlog has its own NAPI instance, so `process_backlog()` takes the place of a driver's poll function. The entire receive path ran inside the sender's `sendto()`. This is also how loopback works, and it is why one CPU in a busy veth setup can show high softirq time on behalf of a process in another namespace.

---

### The sk_buff

---

Every packet in the kernel is a `struct sk_buff`. The structure holds metadata only; the packet data lives in a separate buffer.

![An sk_buff of 232 bytes points into a data buffer with headroom, headers, payload, tailroom and skb_shared_info](../../assets/img/linux/netstack-skb.svg)

The sizes, from the BTF of this kernel:

| Structure | Size | What it is |
|---|---|---|
| `struct sk_buff` | 232 bytes | Packet metadata |
| `struct skb_shared_info` | 320 bytes | At the end of every data buffer: page fragments, GSO information, reference count |
| `struct sock` | 808 bytes | Protocol-independent socket |
| `struct tcp_sock` | 2432 bytes | A complete TCP socket (`sock` is inside it) |
| `struct udp_sock` | 1344 bytes | A complete UDP socket |
| `struct net_device` | 2752 bytes | A network interface |
| `struct napi_struct` | 496 bytes | One NAPI instance, usually one per receive queue |

An abridged view of the fields that matter, with their offsets in this build:

```c
struct sk_buff {
	/* next, prev, or an rbtree node (TCP retransmit queue) */
	struct sock          *sk;          /* @24: owning socket, if any                   */
	struct net_device    *dev;         /* the device it arrived on or will leave by     */
	char                 cb[48];       /* @40: scratch space for the current layer      */
	unsigned long        _skb_refdst;  /* the route (dst_entry), with a "no reference" bit */
	unsigned int         len;          /* @112: bytes in the packet, linear + paged      */
	unsigned int         data_len;     /* @116: bytes in frags[] only                    */
	__u16                mac_len, hdr_len;
	__u32                mark;         /* firewall mark (meta mark, -j MARK)              */
	__be16               protocol;     /* EtherType, for example ETH_P_IP                 */
	__u16                transport_header, network_header, mac_header; /* offsets from head */
	sk_buff_data_t       tail;         /* @188: offset from head on 64-bit                */
	sk_buff_data_t       end;          /* @192: offset from head on 64-bit                */
	unsigned char        *head;        /* @200: start of the buffer                       */
	unsigned char        *data;        /* @208: start of the current layer's data         */
	unsigned int         truesize;     /* @216: memory charged to the socket              */
	refcount_t           users;        /* @220                                            */
};
```

Points that older descriptions get wrong:

- **`tail` and `end` are not pointers on 64-bit kernels.** They are 32-bit offsets from `head`, which saves space. Use the `skb_tail_pointer()` and `skb_end_pointer()` helpers, never the fields.
- **There is no `nfmark` field.** It has been `mark` for many years.
- **The route is not a plain pointer.** `_skb_refdst` stores the route together with a flag that says whether the skb holds a reference to it. Read it with `skb_dst()`.

Each layer moves `data` instead of copying the packet:

| Function | Effect | Typical use |
|---|---|---|
| `skb_reserve(skb, n)` | `data` and `tail` += n | Leave room for headers in a new skb |
| `skb_put(skb, n)` | `tail` += n | Append payload |
| `skb_push(skb, n)` | `data` −= n | Prepend a header on transmit |
| `skb_pull(skb, n)` | `data` += n | Strip a header on receive |
| `skb_clone(skb, gfp)` | New `sk_buff`, same data buffer | `tcpdump`, TCP retransmit queue |
| `skb_copy(skb, gfp)` | New `sk_buff` and new data | When the data must be changed |
| `skb_linearize(skb)` | Copy `frags[]` into the linear part | Code that cannot handle fragments |
| `consume_skb(skb)` / `kfree_skb_reason(skb, reason)` | Free: normal end of life, or a drop with a reason | See [Where Packets Are Dropped](#where-packets-are-dropped) |

`len` = (`tail` − `data`) + `data_len`. Large packets from GRO, GSO or zero-copy sends keep most of their data in page fragments, `frags[]` in `skb_shared_info`, not in the linear area.

---

### Sockets

---

A file descriptor for a socket leads to a `struct socket`, which leads to the protocol's `struct sock`. In this kernel `struct socket` has exactly seven fields:

```c
struct socket {
	socket_state            state;  /* SS_UNCONNECTED, SS_CONNECTED, ...           */
	short                   type;   /* SOCK_STREAM, SOCK_DGRAM, SOCK_RAW, ...      */
	unsigned long           flags;
	struct file             *file;
	struct sock             *sk;    /* the protocol's socket: tcp_sock, udp_sock... */
	const struct proto_ops  *ops;   /* connect, bind, sendmsg... for this family    */
	struct socket_wq        wq;     /* wait queue for poll() and blocking calls     */
};
```

Two operation tables sit between the system call and the protocol: `proto_ops` for the address family (`inet_stream_ops` for TCP over IPv4), and `struct proto` for the protocol itself (`tcp_prot`, `udp_prot`).

![Socket buffers: the receive and send queues and their memory accounting](../../assets/img/linux/socket_buffers.png)

Each socket has a receive queue and, for TCP, a write queue. The memory is counted against limits: `sk_rmem_alloc` against `sk_rcvbuf`, and `sk_wmem_queued` against `sk_sndbuf`. The limits count `truesize`, the real memory of each skb, not just the payload. `ss -m` shows all of these as `skmem`:

```text
$ ss -uanm 'sport = :6002'
UNCONN 6912   0           10.0.0.2:6002      0.0.0.0:*
	 skmem:(r6912,rb8192,t0,tb212992,f1280,w0,o0,bl0,d47)
```

`r` is the receive memory in use, `rb` the receive buffer limit, `tb` the send buffer limit, and `d` the drops. The program asked for `SO_RCVBUF` = 4096, and the kernel doubled it to 8192 to allow for overhead, as it always does. Three 1000-byte datagrams used 6912 bytes of `truesize`, so the fourth did not fit. The section on drops below shows what happened to the other 47.

---

### TCP

---

#### The Receive Fast Path

---

TCP's receive function, `tcp_rcv_established()`, starts with **header prediction**: if the segment is the next one in order, has the expected flags and window, and acknowledges something sensible, a short fast path handles it. Otherwise the full RFC 793 processing runs. I traced three 100-byte writes on an established connection, rooted at `tcp_v4_rcv()`:

```text
 1)               |  tcp_v4_rcv() {                    <- segment 1, receiver
 1)               |    tcp_v4_do_rcv() {
 1)               |      tcp_rcv_established() {
 1)   2.685 us    |        tcp_ack();
 1)               |        tcp_data_queue() {          <- slow path
 1)   1.062 us    |          tcp_queue_rcv();
 1)   1.212 us    |          tcp_event_data_recv();
 1)               |          tcp_data_ready() {
 1)   1.002 us    |            sock_def_readable();
 ...
 1)               |  tcp_v4_rcv() {                    <- segment 2, receiver
 1)               |    tcp_v4_do_rcv() {
 1)               |      tcp_rcv_established() {
 1)   3.506 us    |        tcp_queue_rcv();             <- fast path
 1)   1.372 us    |        tcp_event_data_recv();
 1) + 23.754 us   |        __tcp_ack_snd_check();
 1)               |        tcp_data_ready() {
 ...
 1)               |  tcp_v4_rcv() {                    <- an ACK, at the sender
 1)               |    tcp_v4_do_rcv() {
 1)               |      tcp_rcv_established() {
 1) + 11.192 us   |        tcp_ack();
```

The first data segment took the slow path, through `tcp_data_queue()`. That is expected: as the comment above `tcp_rcv_established()` says, the fast path is switched on *inside* `tcp_data_queue()` once everything is in order. Segments 2 and 3 went straight to `tcp_queue_rcv()`. Out-of-order data, a zero window, urgent data, a full receive buffer or unexpected options switch the fast path off again.

A SYN to a listening socket takes another route: `tcp_v4_do_rcv()` → `tcp_rcv_state_process()` → `tcp_conn_request()`, which creates a request socket and answers with SYN-ACK.

![TCP states of a server connection from open to close](../../assets/img/linux/tcp_states.png)

---

#### The TCP Socket

---

`struct tcp_sock` is 2432 bytes. These are the fields you meet most often, all present in 7.0:

| Field | Meaning |
|---|---|
| `rcv_nxt`, `copied_seq`, `rcv_wnd`, `rcv_wup` | Next sequence number expected, data read by the application, the window advertised and the point where it was advertised |
| `snd_una`, `snd_nxt`, `write_seq`, `snd_wnd` | Oldest unacknowledged byte, next byte to send, end of data written by the application, peer's window |
| `snd_cwnd`, `snd_ssthresh` | Congestion window and slow-start threshold, in segments |
| `srtt_us`, `mdev_us`, `rtt_min` | Smoothed RTT and its deviation (both stored scaled), and the minimum RTT seen |
| `packets_out`, `retrans_out`, `delivered` | Segments in flight, retransmitted segments in flight, total delivered |
| `pred_flags` | The header prediction word for the fast path |

The retransmission timeout is not in `tcp_sock`: it is `icsk_rto` in `struct inet_connection_sock`, which TCP shares with other connection-oriented protocols.

---

#### Reading `ss -ti`

---

You rarely need to read these fields from the kernel. `ss -ti` prints them for every connection. This is an `iperf3` sender in the middle of a transfer over the 20 ms veth link, using CUBIC:

```text
ESTAB 0      3118520      10.0.0.1:48676     10.0.0.2:5201
	 cubic wscale:8,8 rto:221 rtt:20.645/0.18 mss:1448 pmtu:1500 rcvmss:536 advmss:1448 cwnd:624
	 bytes_sent:29056397 bytes_acked:28789646 segs_out:20126 segs_in:248 data_segs_out:20124
	 send 350129135bps lastsnd:13 lastrcv:2407 lastack:13 pacing_rate 700249784bps
	 delivery_rate 114846872bps delivered:19940 busy:2406ms rwnd_limited:2324ms(96.6%)
	 unacked:185 rcv_space:14480 rcv_ssthresh:64088 notsent:2851768 minrtt:20.148
	 snd_wnd:266752 rcv_wnd:64256
```

| Field | Here | What it tells you |
|---|---|---|
| `Send-Q` (third column) | 3118520 | Bytes in the socket that are not yet acknowledged |
| `rtt` | 20.645/0.18 ms | `srtt_us` and `mdev_us`: the 20 ms of `netem` delay, very stable |
| `rto` | 221 ms | 200 ms minimum plus RTT terms |
| `cwnd` | 624 segments | About 900 KB may be in flight |
| `unacked` | 185 segments | Only 185 were in flight, well below `cwnd` |
| `snd_wnd` | 266752 | The receiver's advertised window: about 260 KB |
| `rwnd_limited` | 96.6 % | **The sender spent 96.6 % of its time limited by the receiver's window** |
| `notsent` | 2851768 | Bytes written by the application but not yet sent |
| `pacing_rate`, `delivery_rate` | 700 / 115 Mbit/s | What TCP could send, and what was actually delivered |

The diagnosis is in one field. This transfer was not limited by congestion or the network but by the receiver: 266,752 bytes per 20 ms is about 107 Mbit/s, close to the measured delivery rate. The receiver's buffer auto-tuning (`rcv_space`, up to `tcp_rmem[2]`) grows the window over time, which is why the 4-second average came out higher, at 567 Mbit/s. The fields `rwnd_limited`, `sndbuf_limited` and `busy` are the quickest way to find out who is holding a TCP connection back.

With BBR (`iperf3 -C bbr`, after `modprobe tcp_bbr`), `ss` also shows the model the algorithm keeps:

```text
	 bbr wscale:8,8 rto:221 rtt:20.072/0.059 ... cwnd:4452 ssthresh:2556 ...
	 bbr:(bw:1140443472bps,mrtt:20.021,pacing_gain:1.25,cwnd_gain:2) ...
	 sndbuf_limited:618ms(25.6%) ... snd_wnd:8228608
```

Here BBR had measured the bottleneck at 1.14 Gbit/s and the minimum RTT at 20.021 ms, and was probing for more bandwidth (`pacing_gain` 1.25). In this run the receiver had opened its window to 8 MB, and the sender's own buffer was now the limit a quarter of the time.

---

#### Congestion Control

---

```bash
sysctl net.ipv4.tcp_congestion_control           # cubic
sysctl net.ipv4.tcp_available_congestion_control # reno cubic (others load as modules)
modprobe tcp_bbr && sysctl -w net.ipv4.tcp_congestion_control=bbr
```

| Algorithm | Signal | Notes |
|---|---|---|
| `cubic` | Loss | The default since 2.6.19. Grows `cwnd` as a cubic function of the time since the last loss |
| `bbr` | Bandwidth and RTT model | From Google. Paces at the estimated bottleneck rate and does not treat random loss as congestion |
| `reno` | Loss | The classic algorithm, always built in |
| `dctcp` | ECN marks | For data centres whose switches mark ECN |

BBR depends on pacing. Since Linux 4.13 TCP paces by itself if the qdisc does not, so `fq` is no longer required, but `fq` still paces more efficiently. An application can choose the algorithm per socket with `setsockopt(TCP_CONGESTION)`.

---

### Offloads: Why tcpdump Shows 65 KB Packets

---

During the same transfer, I captured the sender's packets on the veth device, which has an MTU of 1500:

```text
--- packet sizes on va (MTU 1500), TSO and GSO on
65160 65160 65160 65160 46048 65160 65160 65160
--- packet sizes, after ethtool -K va tso off gso off
1448 1448 1448 1448 1448 1448 1448 1448
```

With segmentation offload on, TCP builds segments of up to 64 KiB and the device, or the GSO code just before the driver, cuts them into MSS-sized pieces. `tcpdump` captures at the device, **before** that segmentation, so it shows these super-packets. Wireshark reports them as packets larger than the MTU. That is not a bug in the capture. On veth they are never segmented at all, because the receiving side accepts the large skb as it is.

| Feature (`ethtool -k`) | Direction | What it does |
|---|---|---|
| `tcp-segmentation-offload` (TSO) | TX | The NIC segments large TCP skbs |
| `generic-segmentation-offload` (GSO) | TX | The kernel segments in software, as late as possible: in `validate_xmit_skb()` |
| `generic-receive-offload` (GRO) | RX | The kernel merges segments in the NAPI poll |
| `rx-gro-hw` | RX | The NIC merges segments, with rules that keep the result forwardable |
| `large-receive-offload` (LRO) | RX | Older hardware merging. It breaks routing and bridging, so it must be off on routers |
| `tx-checksumming`, `rx-checksumming` | Both | The NIC computes or verifies checksums |

The virtio-net card in this guest, with QEMU's user-mode network back end, offered checksum verification (`rx-checksumming: on [fixed]`) but no transmit offloads. `ethtool -k` showed `tcp-segmentation-offload: off` and `generic-segmentation-offload: off [requested on]`. What a device can offload depends on the hardware and, in a VM, on the back end.

---

### Spreading the Work across CPUs

---

| Mechanism | Where | What it does |
|---|---|---|
| **RSS** (Receive Side Scaling) | NIC hardware | Hashes each flow to one of several receive queues; each queue has its own interrupt and NAPI instance |
| **RPS** (Receive Packet Steering) | Software, in the receive path | For NICs with too few queues: hashes the flow and processes it on another CPU's backlog |
| **RFS** (Receive Flow Steering) | Software, with RPS | Prefers the CPU where the application reading the flow last ran |
| **XPS** (Transmit Packet Steering) | Software, on transmit | Maps CPUs to transmit queues to avoid lock contention |

```bash
ethtool -l eth0                                       # number of queues
ethtool -L eth0 combined 8                            # change it
grep eth0 /proc/interrupts                            # one IRQ per queue
echo 4 > /proc/irq/<IRQ>/smp_affinity_list            # pin a queue's IRQ to CPU 4
echo f > /sys/class/net/eth0/queues/rx-0/rps_cpus     # RPS: CPUs 0-3 for queue 0
echo 32768 > /proc/sys/net/core/rps_sock_flow_entries # RFS
echo 4096 > /sys/class/net/eth0/queues/rx-0/rps_flow_cnt
```

`irqbalance` moves interrupts around by default. Stop it or exclude the NIC's IRQs if you pin them yourself.

---

### Where Packets Are Dropped

---

Since Linux 5.17, almost every place that discards a packet calls `kfree_skb_reason()` with a reason code. Packets that end their life normally go through `consume_skb()` instead, so the `skb:kfree_skb` tracepoint shows **only drops**, each with its reason and the function that dropped it. The mainline tree defines 125 reasons in `include/net/dropreason-core.h`.

I caused four kinds of drop in the guest with the tracepoint enabled:

```bash
echo 1 > /sys/kernel/tracing/events/skb/kfree_skb/enable
cat /sys/kernel/tracing/trace_pipe
```

```text
count  location                                 reason
   47  udp_queue_rcv_one_skb+0x446/0x5a0        SOCKET_RCVBUFF
    3  udp_destruct_common+0xbe/0x110           NOT_SPECIFIED
    1  tcp_v4_rcv+0x9c/0xf20                    NO_SOCKET
    1  nft_do_chain+0x3da/0x650                 NETFILTER_DROP
    1  __udp4_lib_rcv+0x499/0x5f0               NO_SOCKET
```

| Test | Reason | Also counted in |
|---|---|---|
| UDP datagram to a closed port | `NO_SOCKET` in `__udp4_lib_rcv()` | `UdpNoPorts`; the sender gets ICMP port unreachable |
| TCP SYN to a closed port | `NO_SOCKET` in `tcp_v4_rcv()` | The sender gets a RST: `Connection refused` |
| 50 datagrams to a socket with an 8 KiB buffer that nobody reads | `SOCKET_RCVBUFF` × 47 | `UdpRcvbufErrors` 47, `UdpInErrors` 47, `ss -m` `d47` |
| nftables rule `udp dport 6003 drop` | `NETFILTER_DROP` in `nft_do_chain()` | The rule's counter, if it has one |

The three `NOT_SPECIFIED` entries came from `udp_destruct_common()`: the three datagrams still queued when the program closed its socket.

On a production system you do not need a trace buffer. The counters tell you most of it:

```text
$ nstat | grep -E "Udp(InDatagrams|RcvbufErrors|InErrors)"
UdpInErrors                     47                 0.0
UdpRcvbufErrors                 47                 0.0
```

| Where to look | What it counts |
|---|---|
| `ip -s link show eth0` | Per-device RX/TX packets, errors, drops, missed (ring overflows) |
| `ethtool -S eth0` | Driver and hardware counters: ring full, CRC errors, per-queue counts |
| `/proc/net/softnet_stat` | Per CPU: processed, dropped (backlog full), time_squeeze, RPS received, flow limit, backlog length, CPU number |
| `nstat`, `/proc/net/snmp`, `/proc/net/netstat` | Protocol counters: `UdpRcvbufErrors`, `TcpExtListenOverflows`, `TcpExtTCPBacklogDrop`, retransmits |
| `ss -tinm` / `ss -uanm` | Per-socket buffers, drops (`d`), RTT, window limits |
| `skb:kfree_skb` tracepoint | Every drop, with the reason and the function |

`/proc/net/softnet_stat` has one line per CPU, in hexadecimal. In the guest, CPU 0 had processed 0x2e (46) packets with no drops and no squeezes. Read it with the column list in `net/core/net-procfs.c`, because several columns are now always zero (`was fastroute`, `was cpu_collision`).

`perf` and `bpftrace` can show the same tracepoint with stack traces, for example `perf record -e skb:kfree_skb -g` or `bpftrace -e 'tracepoint:skb:kfree_skb { @[args->reason] = count(); }'`.

---

### Routing and Neighbours

---

Routes live in the **FIB**, an LC-trie per table. `ip route get` runs the same lookup as a real packet, including policy rules, and is the best tool for "why does this packet leave by that interface":

```text
$ ip route get 10.0.0.2
10.0.0.2 dev va src 10.0.0.1 uid 0
    cache
$ cat /proc/net/fib_triestat
Basic info: size of leaf: 48 bytes, size of tnode: 40 bytes.
Main:
	Aver depth:     3.00
	Max depth:      4
	Leaves:         7
	Prefixes:       7
```

**Policy routing** chooses a table by rules before the lookup:

```bash
ip rule list                       # 0: local, 32766: main, 32767: default
echo "100 isp2" >> /etc/iproute2/rt_tables
ip route add default via 10.0.0.1 table isp2
ip rule add from 10.0.0.0/24 table isp2 priority 100
ip route get 8.8.8.8 from 10.0.0.5 iif eth1   # test the rule
```

The **neighbour** subsystem (ARP for IPv4, NDP for IPv6) maps the next hop to a MAC address. Entries move through states, `INCOMPLETE`, `REACHABLE`, `STALE`, `DELAY`, `PROBE`, `FAILED`, and `ip neigh` shows them:

```text
$ ip neigh show
10.0.0.2 dev va lladdr 3e:27:d3:0e:24:e9 REACHABLE
```

```bash
ip neigh add 192.168.1.1 lladdr aa:bb:cc:dd:ee:ff dev eth0 nud permanent  # static entry
ip neigh flush dev eth0
```

On hosts with many neighbours (container hosts, big L2 segments), the table can overflow. "neighbour table overflow" in the kernel log means `net.ipv4.neigh.default.gc_thresh3` is too low.

---

### Netfilter, tc and XDP in the Path

---

A packet meets three programmable layers. Each has its own post or section:

- **XDP** runs in the driver, before an skb exists, and returns a verdict per packet.
- **tc** (ingress and egress) runs on skbs at the device layer, in `__netif_receive_skb_core()` and `__dev_queue_xmit()`.
- **netfilter** runs at five hooks in the IP layer: PREROUTING, INPUT, FORWARD, OUTPUT and POSTROUTING.

The `nf_hook_slow()` calls in the transmit trace are netfilter running. The order of all these hooks, nftables rule sets, conntrack and NAT, and shaping with HTB, fq_codel and cake are covered in [Netfilter and Traffic Control](/blog/linux-netfilter-and-traffic-control/).

![XDP verdicts: drop, pass, transmit, redirect or abort before an sk_buff exists](../../assets/img/linux/xdp.png)

```bash
ip link set dev eth0 xdpdrv obj xdp_prog.o sec xdp   # native mode: fails if the driver has no XDP support
ip link set dev eth0 xdpgeneric obj xdp_prog.o sec xdp  # generic mode: after the skb is built, slower
ip link set dev eth0 xdp off
```

The default qdisc is worth knowing. The kernel's built-in default is `pfifo_fast`, which the minimal guest used. systemd changes it to `fq_codel` through `/usr/lib/sysctl.d/50-default.conf`, which is why the Ubuntu host showed `net.core.default_qdisc = fq_codel`. Multi-queue devices get `mq` as the root, with one default qdisc per transmit queue under it.

---

### Virtual Devices and Namespaces

---

| Type | What it is | Create |
|---|---|---|
| `veth` | A pair of devices: a packet sent on one is received on the other | `ip link add veth0 type veth peer name veth1` |
| `bridge` | A software L2 switch | `ip link add br0 type bridge` |
| `vlan` | 802.1Q tagged sub-interface | `ip link add link eth0 name eth0.100 type vlan id 100` |
| `macvlan` | Extra MAC addresses on one NIC | `ip link add mv0 link eth0 type macvlan mode bridge` |
| `ipvlan` | Extra IP addresses sharing one MAC | `ip link add iv0 link eth0 type ipvlan mode l3` |
| `tun` / `tap` | A device whose other end is a file descriptor in a program: IP packets or Ethernet frames | `ip tuntap add tun0 mode tun` |
| `dummy` | A device that accepts and discards everything, useful for addresses | `ip link add dummy0 type dummy` |
| `bond` | Link aggregation and failover | `ip link add bond0 type bond mode 802.3ad` |
| `vxlan`, `wireguard`, `gre` | Tunnels | `ip link add wg0 type wireguard` |

A **network namespace** has its own devices, addresses, routes, neighbour tables, netfilter rules, sockets and `/proc/sys/net` settings. The tests above used exactly this setup:

```bash
ip netns add a; ip netns add b
ip link add va type veth peer name vb
ip link set va netns a; ip link set vb netns b
ip -n a addr add 10.0.0.1/24 dev va; ip -n a link set va up; ip -n a link set lo up
ip -n b addr add 10.0.0.2/24 dev vb; ip -n b link set vb up; ip -n b link set lo up
ip netns exec a tc qdisc add dev va root netem delay 10ms   # optional: add latency
ip netns exec a ping -c 3 10.0.0.2
ip netns del a; ip netns del b
```

`ip netns exec` also remounts `/sys` for the namespace. Tools that read `/sys/class/net` see the namespace's devices, but anything else mounted under `/sys`, such as tracefs, disappears inside it. Mount tracefs at another path if you trace from inside a namespace.

Docker's default network is this pattern with a bridge: one veth pair per container, the host ends attached to `docker0`, and masquerading for outbound traffic.

![Container networking in Docker bridge mode](../../assets/img/linux/host_network_namespace.png)

---

### Zero Copy

---

Copying data between user space and the kernel costs CPU at high rates. The options:

| Method | Since | What it avoids |
|---|---|---|
| `sendfile()`, `splice()` | 2.2, 2.6.17 | The copy into and out of user space: page cache pages go into the skb as fragments |
| `MSG_ZEROCOPY` | 4.14 (TCP) | The copy from a user buffer: the pages are pinned until the NIC is done |
| io_uring zero-copy send (`IORING_OP_SEND_ZC`) | 6.0 | The same, with completions through the ring |
| Device memory TCP | 6.12 | The payload never enters host memory: received data goes directly to device memory such as a GPU |

`MSG_ZEROCOPY` is not "set a flag and done". The buffer must not be changed until the kernel reports completion on the socket's error queue:

```c
int one = 1;
setsockopt(fd, SOL_SOCKET, SO_ZEROCOPY, &one, sizeof(one));
send(fd, buf, len, MSG_ZEROCOPY);
/* later: recvmsg(fd, &msg, MSG_ERRQUEUE) returns a sock_extended_err with
 * ee_origin == SO_EE_ORIGIN_ZEROCOPY and the range of completed sends in ee_info..ee_data.
 * Only then may buf be reused. */
```

Pinning pages has a cost, so for small writes (below about 10 KB) a normal copy is faster.

---

### Defaults and Tuning

---

The most-copied tuning lists contain values that are wrong for current kernels. These are the defaults measured in the guest (1.5 GiB of RAM; some values scale with memory):

| Setting | Default | Notes |
|---|---|---|
| `net.core.netdev_budget` | 300 | Packets per `net_rx_action()` run. Raise it if `time_squeeze` grows |
| `net.core.netdev_budget_usecs` | 2000 | Time limit for the same |
| `net.core.netdev_max_backlog` | 1000 | Per-CPU backlog (RPS, veth, loopback). Raise it if `softnet_stat` column 2 grows |
| `net.core.somaxconn` | 4096 | Maximum `listen()` backlog. It was 128 before Linux 5.4 |
| `net.ipv4.tcp_max_syn_backlog` | 128 | Scales with memory |
| `net.core.rmem_max`, `wmem_max` | 4194304 | Upper limit for `SO_RCVBUF` / `SO_SNDBUF` set by applications |
| `net.ipv4.tcp_rmem` | 4096 131072 11037568 | min, default, max for auto-tuning. The default is 128 KiB, not the 87380 of old guides |
| `net.ipv4.tcp_wmem` | 4096 16384 4194304 | Same for sending |
| `net.ipv4.tcp_tw_reuse` | 2 | Reuse TIME_WAIT for **outgoing** connections on loopback only. 1 = all outgoing. It never affects incoming connections |
| `net.ipv4.tcp_fin_timeout` | 60 | Time in FIN_WAIT_2, not TIME_WAIT. TIME_WAIT is a fixed 60 s |
| `net.ipv4.tcp_fastopen` | 1 | Client only. 3 = client and server |
| `net.ipv4.tcp_notsent_lowat` | 4294967295 | No limit. Values such as 131072 reduce latency for interactive streams |
| `net.ipv4.tcp_keepalive_time` | 7200 | Seconds before the first keepalive probe |
| `net.ipv4.tcp_syncookies` | 1 | Cookies only when the SYN queue overflows |
| `net.ipv4.ip_forward` | 0 | 1 on routers and container hosts |
| `net.ipv4.conf.all.rp_filter` | 0 | Many distributions set 2 (loose) through systemd |

Some rules for changing them:

- **Raise buffer limits for long fat paths.** A transfer at 1 Gbit/s over a 100 ms path needs a window of 12.5 MB, larger than the 11 MB `tcp_rmem` maximum here. Raise `tcp_rmem[2]` and `tcp_wmem[2]`, and leave the defaults alone so idle sockets stay small.
- **Do not set `SO_RCVBUF` in applications unless you must.** Setting it switches off TCP's receive buffer auto-tuning for that socket.
- **Measure first.** `rwnd_limited` and `sndbuf_limited` in `ss -ti`, `time_squeeze` in `softnet_stat`, and drop reasons tell you which limit you hit. Changing ten sysctls at once does not.

Settings belong in a file under `/etc/sysctl.d/`, loaded with `sysctl --system`:

```bash
cat > /etc/sysctl.d/90-network.conf <<'EOF'
net.core.default_qdisc = fq
net.ipv4.tcp_congestion_control = bbr
net.ipv4.tcp_rmem = 4096 131072 33554432
net.ipv4.tcp_wmem = 4096 16384 33554432
net.core.rmem_max = 33554432
net.core.wmem_max = 33554432
EOF
sysctl --system
```

---

### Tracing It Yourself

---

All the call graphs in this post came from tracefs, with no extra tools:

```bash
cd /sys/kernel/tracing
echo function_graph > current_tracer
echo 'udp_sendmsg ip_output __dev_queue_xmit dev_hard_start_xmit' > set_ftrace_filter
echo udp_sendmsg > set_graph_function          # only graphs that start here
echo 1 > tracing_on; <send one packet>; echo 0 > tracing_on
cat trace
echo nop > current_tracer; echo > set_ftrace_filter; echo > set_graph_function
```

Three practical points:

- **Filter the functions** with `set_ftrace_filter`. A full graph of one packet is thousands of lines.
- **Some functions are inlined** and cannot be traced; `available_filter_functions` lists the ones that can. In this build `__netif_receive_skb_core()`, `napi_gro_receive()` and `kfree_skb_reason()` were among them, so trace their callers instead.
- **Tracing is system-wide.** On a busy machine, limit it with `set_ftrace_pid` or `tracing_cpumask`, or trace in a VM.

---

### Summary

---

1. A received packet costs an interrupt only to schedule NAPI. The work happens in the `NET_RX` softirq: the driver's poll function, GRO, then the list receive path through IP and the protocol, limited by a weight of 64 and a budget of 300 packets or 2 ms.
2. Transmit runs in the sender's context, from `udp_sendmsg()` or `tcp_sendmsg()` through IP output, the neighbour cache and the qdisc to the driver's `ndo_start_xmit()`. Over veth and loopback, the receiver's softirq runs inside the sender's system call.
3. An `sk_buff` is 232 bytes of metadata. The data is in a separate buffer, with headers added and removed by moving `data`, and large packets kept in page fragments.
4. TCP's header prediction handles in-order data with a short fast path. The first data segment, and anything unusual, goes through `tcp_data_queue()`.
5. `ss -ti` shows why a connection is slow: `rwnd_limited`, `sndbuf_limited`, `rtt`, `cwnd`, `pacing_rate`.
6. Since 5.17, drops carry reasons. The `skb:kfree_skb` tracepoint names the reason and the function, and `nstat`, `ss -m` and `softnet_stat` count them.
7. `tcpdump` sees packets before segmentation, so 64 KiB "packets" on a 1500-byte link are normal with TSO or GSO.
8. Many tuning guides are out of date: the defaults are larger, `tcp_tw_reuse` only affects outgoing connections, and `SO_RCVBUF` disables auto-tuning.

---

### References

---

[1] Linux kernel documentation, "Networking": NAPI, segmentation offloads, scaling (RSS, RPS, RFS, XPS), timestamping and `MSG_ZEROCOPY`. https://docs.kernel.org/networking/index.html \
[2] Linux kernel source, `net/core/dev.c` (`net_rx_action`, `__dev_queue_xmit`), `net/core/gro.c`, `net/ipv4/ip_input.c`, `net/ipv4/udp.c`, `net/ipv4/tcp_input.c` (`tcp_rcv_established`), `include/linux/skbuff.h`, `include/net/dropreason-core.h`, `net/core/net-procfs.c`. https://git.kernel.org/pub/scm/linux/kernel/git/torvalds/linux.git \
[3] Linux kernel documentation, "ftrace - Function Tracer". https://docs.kernel.org/trace/ftrace.html \
[4] Linux kernel documentation, "IP Sysctl" and "/proc/sys/net". https://docs.kernel.org/networking/ip-sysctl.html \
[5] `ss(8)`, `ip-route(8)`, `ip-rule(8)`, `ip-neighbour(8)`, `ethtool(8)`, `nstat(8)` manual pages. \
[6] N. Cardwell et al., "BBR: Congestion-Based Congestion Control", ACM Queue, 2016. \
[7] Rami Rosen, "Linux Kernel Networking: Implementation and Theory", Apress, 2014.
