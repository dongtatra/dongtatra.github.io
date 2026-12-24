---
title: 'Virtual Private Network'
description: 'How a VPN actually works: site-to-site versus remote-access deployments, the OSI layer each tunneling protocol operates at, why PPTP and plain L2TP are broken or incomplete, IPsec IKEv1/IKEv2 phase 1 and phase 2 negotiation, and where OpenVPN and WireGuard fit today.'
pubDate: 'July 17 2025'
updatedDate: 'Dec 24 2026'
heroImage: '../../assets/hero/vpn.jpg'
category: 'Network Protocols'
---

### Overview

---

A **Virtual Private Network (VPN)** builds a logically private, encrypted path for traffic across a network you do not control — almost always the public internet. "Virtual" is the operative word: no new physical link is provisioned, so the privacy and the topology both come entirely from encapsulation and encryption applied in software, not from the underlying network.

There is no single "VPN layer." Depending on the protocol, the tunnel is built at Layer 2 (PPTP, L2TP — carrying PPP frames), Layer 3 (IPsec, WireGuard — carrying IP packets), or Layer 4 and above (TLS-based "SSL VPN" — carrying a TCP/UDP stream, or individual HTTP requests for a clientless portal). That choice determines what the VPN can carry: a Layer 2 or Layer 3 tunnel is protocol-agnostic and can carry anything IP can, including broadcast and multicast if bridged at Layer 2, while a Layer 4+ tunnel typically forwards a narrower set of application traffic.

In practice almost every deployment is one of two shapes: **site-to-site**, connecting two networks, or **remote-access**, connecting one device to a network.

---

### Site-to-Site VPN

---

A site-to-site VPN runs between two gateway devices — usually firewalls or routers — and encrypts everything that crosses it, without any VPN software running on the hosts behind either gateway. Each site's internal subnets become reachable from the other site as if a leased line connected them, at the cost of the Internet path's latency and availability. This is the standard way to connect branch offices, data centers, or two organizations that need to share internal resources without exposing them publicly. IPsec is the near-universal choice for this deployment model because the gateways, not the end hosts, do all the work.

![Site-to-site IPsec VPN between two Cisco router gateways, encrypting traffic between two office networks over the internet](../../assets/img/networking/cisco-routers-s2s-ipsec-vpn-1.png)

---

### Remote-Access VPN

---

A remote-access VPN (also called mobile VPN) terminates on individual client devices rather than a second gateway: a laptop or phone runs a VPN client that builds a tunnel to a concentrator at the organization's edge, and from the user's point of view the device behaves as if it were plugged into the office network. This is what lets a traveling employee reach internal file shares, intranet sites and mail servers that are not exposed to the internet. The two frameworks that dominate this space, IPsec and TLS ("SSL VPN"), are covered in detail below.

![Remote-access VPN: an individual laptop connects over the internet to a VPN gateway at the organization's data center](../../assets/img/networking/remote-access-vpn.png)

---

### Why Use a VPN?

---

The clearest way to see the value is a worked example. A bank's head office in Washington runs a LAN of 100 hosts behind a gateway with a public IP address. The bank also has branches in Mumbai and Tokyo. Without a VPN, a user in Mumbai reaching an internal application in Washington has two bad options: expose that application directly to the internet, or route everything through a dedicated private circuit (MPLS, leased line) that is expensive to provision and scale.

![A remote branch office reaches the head office's internal network over an encrypted VPN tunnel instead of a dedicated private circuit](../../assets/img/networking/why-vpn.jpg)

A site-to-site or remote-access VPN solves this by **extending the private address space over the public internet**: the Mumbai host (or the Mumbai office's gateway) gets an address drawn from, or routed into, the Washington LAN's address range, and from that point on it is reachable — and reaches internal resources — exactly as if it were physically local. The internet in the middle is just a transport; the encryption and tunneling make its untrusted nature irrelevant to anything running inside the tunnel.

---

### How a VPN Works

---

A VPN client or gateway intercepts outbound traffic before it reaches the normal network stack, encapsulates it (wrapping the original packet or frame inside a new one addressed to the remote VPN endpoint), encrypts the payload, and sends it to the peer over the untrusted network. The peer reverses the process: decrypts, strips the outer header, and forwards the original packet onto the destination network. To everything outside the tunnel, the only visible traffic is encrypted packets between the two VPN endpoints — the original source, destination and payload are hidden, though packet sizes and timing can still leak some information (traffic analysis).

---

### VPN Protocols

---

The protocols below differ mainly in three things: which OSI layer they tunnel, whether they provide encryption themselves or rely on something else for it, and whether their cryptography still holds up today.

| Protocol | Layer | Encryption | Status |
|----------|-------|------------|--------|
| **PPTP** | 2 (PPP over GRE) | MS-CHAPv2 / MPPE | **Broken.** Do not use |
| **L2TP** (alone) | 2 (PPP over UDP) | None | Needs IPsec for confidentiality |
| **L2TP/IPsec** | 2 over 3 | IPsec (ESP) | Usable, mostly superseded |
| **IPsec (IKEv1)** | 3 | ESP/AH, IKE-negotiated | Legacy; prefer IKEv2 |
| **IPsec (IKEv2)** | 3 | ESP, IKE-negotiated | Current standard for site-to-site and many remote-access deployments |
| **SSTP** | 4-7 (PPP over TLS) | TLS | Windows-only, proprietary (MS-SSTP) |
| **TLS/SSL VPN (OpenVPN, portals)** | 3-7 | TLS | Widely deployed, flexible |
| **WireGuard** | 3 | Fixed modern suite (Noise, ChaCha20-Poly1305, Curve25519) | Current, fastest, simplest |

---

#### Point-to-Point Tunneling Protocol (PPTP)

---

PPTP (RFC 2637) is Microsoft's original VPN protocol: it tunnels PPP over a [GRE](/blog/overlay_tunnels/#generic-routing-encapsulation-gre) data channel alongside a TCP control channel. Its authentication, MS-CHAPv2, and its encryption, MPPE, were both comprehensively broken years ago — a 2012 demonstration showed the entire MS-CHAPv2 handshake could be reduced to a single DES key crack, recoverable in under a day on commodity hardware. PPTP should not be deployed anywhere traffic confidentiality matters; it survives today mainly in legacy configurations that have not been revisited.

---

#### Layer 2 Tunneling Protocol (L2TP)

---

L2TP (RFC 2661) tunnels PPP frames over UDP 1701. On its own it provides **no encryption or authentication at all** — it is purely a tunneling mechanism, originally designed to combine the best of PPTP and Cisco's L2F. In practice it is almost never deployed alone; "L2TP/IPsec" wraps the L2TP/PPP traffic inside an IPsec ESP tunnel, which does the actual encryption and authentication. The combination is still common in consumer and small-business VPN clients because support is built into most operating systems, but it has largely been superseded by IKEv2/IPsec and WireGuard, which avoid L2TP's extra encapsulation layer.

---

#### IPsec (IP Security)

---

IPsec (RFC 4301) operates at Layer 3, so it protects whatever IP carries — TCP, UDP, ICMP, anything — without the application needing to know the tunnel exists. It is a framework rather than a single protocol: **ESP** (RFC 4303) provides encryption and integrity and is used in nearly all deployments; **AH** (RFC 4302) provides integrity only, has no encryption, and is rarely used because it cannot traverse NAT (it authenticates the IP header itself, which NAT rewrites). **IKE** negotiates the keys and security parameters that ESP uses.

IPsec's strength is also its cost: the framework's flexibility means every peer pair must agree on a long list of parameters (encryption, hashing, Diffie-Hellman group, lifetimes, identities), and misconfigured or mismatched parameters are the single most common cause of IPsec tunnels failing to establish. It is used for both site-to-site and remote-access connectivity, and remains the default choice wherever a vendor-neutral, standards-based tunnel between two gateways is required. The [Overlay Tunnels](/blog/overlay_tunnels/#ipsec-fundamentals) post goes deeper into the AH/ESP packet formats, transport versus tunnel mode, and GRE-over-IPsec configuration than this overview does.

---

#### TLS / "SSL" VPN

---

What is still commonly called "SSL VPN" almost always runs TLS, not SSL — SSLv3 has been formally deprecated (RFC 7568) since 2015. Two distinct things share this name: a **TLS tunnel client** (such as OpenVPN, below) that builds a full network tunnel the same way IPsec does, just encapsulated in TLS instead of ESP; and a **clientless web portal**, which reverse-proxies individual internal web applications through the browser without ever building a general-purpose tunnel. The portal form needs no client software and is easy to deploy to unmanaged devices, but it only reaches applications the portal explicitly proxies — unlike a true tunnel, it cannot carry arbitrary IP traffic.

TLS's biggest practical advantage over IPsec is firewall traversal: it rides over a single TCP (or, for TLS 1.3 over QUIC, UDP) port, usually 443, which is open almost everywhere, while IPsec's ESP (protocol 50) and IKE (UDP 500/4500) are frequently blocked by restrictive middleboxes.

---

#### Secure Socket Tunneling Protocol (SSTP)

---

SSTP is Microsoft's proprietary protocol (documented as MS-SSTP, not an IETF RFC) that tunnels PPP inside a TLS channel over TCP 443. The TLS wrapper means it traverses firewalls and proxies as well as any other HTTPS traffic, but it is effectively Windows-only, which rules it out for mixed-OS or network-appliance deployments.

---

#### Internet Key Exchange (IKEv1 and IKEv2)

---

IKE is not a competing VPN protocol — it is the key-exchange and negotiation protocol that IPsec depends on to establish its security associations (SAs) without a pre-shared key ever crossing the wire in the clear. **IKEv1** (RFC 2409) negotiates in two phases using Main or Aggressive mode (see below); **IKEv2** (RFC 7296) replaces that two-mode choice with a single, more efficient four-message exchange (`IKE_SA_INIT` + `IKE_AUTH`), adds built-in NAT detection, native mobility support (MOBIKE, RFC 4555, which lets a tunnel survive a client's IP address changing — switching from Wi-Fi to cellular, for instance), and a simpler, less error-prone state machine. New deployments should use IKEv2; it is also what most mobile-device built-in VPN clients speak natively.

---

#### OpenVPN

---

OpenVPN is the most widely deployed open-source TLS-based VPN. It authenticates peers with OpenSSL/TLS — certificates, pre-shared static keys, or username/password over TLS — and then derives a symmetric key for the data channel using that TLS session, a design that gives it the same certificate infrastructure and cipher agility as HTTPS. It can emulate a Layer 3 tunnel ([`tun`](/blog/networkstack/#virtual-devices-and-namespaces), routing IP packets) or a Layer 2 bridge (`tap`, carrying full Ethernet frames including broadcast traffic), which IPsec and WireGuard cannot do without an additional bridging layer. The historical cost of that flexibility was performance: classic OpenVPN runs its data channel in userspace, which is slower than a kernel-resident tunnel; newer releases narrow this gap with a kernel data-channel offload (DCO) driver.

---

#### WireGuard

---

WireGuard is the newest major tunneling protocol and, by design, the simplest: it has no cipher negotiation at all. Every tunnel uses a single, fixed, modern cryptographic suite built on the Noise Protocol Framework — Curve25519 for key exchange, ChaCha20-Poly1305 for authenticated encryption, BLAKE2s for hashing — so there is no downgrade attack surface and no legacy-cipher support to maintain. Peers are identified purely by public keys, configuration is a handful of lines, and the reference implementation is roughly a few thousand lines of code against OpenVPN's and IPsec's tens of thousands, which matters directly for auditability. It has shipped in the mainline Linux kernel since 5.6 (2020) as a native [network device type](/blog/networkstack/#virtual-devices-and-namespaces) and is now the fastest tunnel available on commodity hardware in most benchmarks.

The trade-off is maturity of surrounding tooling, not the protocol itself: WireGuard has no built-in concept of user authentication, dynamic IP address assignment policy, or per-user access control beyond a static public-key-to-allowed-IPs mapping — any of that has to be built by an orchestration layer on top (as most commercial "WireGuard-based" VPN products do). That is the main reason large enterprises with complex authentication and routing-policy requirements still deploy IPsec or OpenVPN rather than raw WireGuard.

---

### Setting Up an IPsec Site-to-Site VPN Tunnel

---

Both gateways must first agree on how they will authenticate each other: a **pre-shared key** (PSK) or **digital certificates**, with both sides configured identically — mixing the two is not possible, and a mismatched PSK is one of the most common causes of a tunnel that negotiates Phase 1 but never completes it. IKE then negotiates the tunnel in two stages, universally called Phase 1 and Phase 2 regardless of whether IKEv1 or IKEv2 is used underneath.

---

#### Phase 1: the IKE SA

---

Phase 1 builds a secure, authenticated channel whose only job is to protect the Phase 2 negotiation that follows. With **IKEv1**, this happens in one of two modes:

- **Main mode** (six messages) protects peer identities with encryption from the third message onward. It is the default and the only mode that should be used with pre-shared keys, because PSK authentication requires both peers to be identified before the shared secret can be verified — and Main mode keeps that identification encrypted.
- **Aggressive mode** (three messages) is faster but sends the initiator's identity and PSK hash in the clear in the first exchange. This is a well-known weakness: a passive eavesdropper can capture that hash and run an offline dictionary attack against the PSK with tools such as `ike-scan`/`psk-crack`, with no interaction with the gateway at all. Aggressive mode exists for cases where the responder cannot know the initiator's identity in advance of authentication — a dynamic-IP peer, or a remote-access client — and should otherwise be avoided, especially with PSK authentication.

**IKEv2** removes this choice entirely: `IKE_SA_INIT` establishes the secure channel and negotiates cryptography in two messages, then `IKE_AUTH` authenticates both peers and negotiates the first Child SA (the Phase 2 equivalent) in two more — always, with identities protected, regardless of addressing.

Within Phase 1 you configure:

- The **peer identities** — IP address, FQDN, email address or certificate subject — for both the local and remote gateway.
- **NAT-Traversal** (RFC 3947): required if either gateway sits behind [NAT](/blog/ip_services/#network-address-translation), since ESP has no port numbers for a NAT device to use for connection tracking; when NAT is detected, ESP is re-encapsulated in UDP 4500.
- **Dead Peer Detection** (RFC 3706), often still labeled "keepalive" in vendor UIs: periodic liveness probes that fail the tunnel over to a backup path if the peer stops responding — useful with dual-ISP gateways.
- The Phase 1 **proposal**: an encryption algorithm, a hash/integrity algorithm, an authentication method, a Diffie-Hellman group, and an SA lifetime. **Avoid DES, 3DES and MD5 outright** — DES's 56-bit key and 3DES's 64-bit block (vulnerable to the Sweet32 collision attack) are both obsolete, and MD5 has known practical collision attacks. Use **AES-256** with **SHA-256 or stronger**, and a Diffie-Hellman group of **14 or higher** (or an elliptic-curve group, 19-21) — groups 1, 2 and 5 use MODP primes too short for today's compute and should be treated as deprecated. You may configure multiple acceptable proposals for compatibility, but the fewer and stronger the better: every additional accepted proposal is an additional downgrade target.

![The IKEv2 exchange: IKE_SA_INIT negotiates the IKE SA, and IKE_AUTH authenticates the peers and establishes the first Child SA](../../assets/img/networking/The-IKEv2-exchanged-packets.png)

---

#### Phase 2: the Child SA (Quick Mode)

---

Phase 2 (IKEv1 calls this exchange Quick Mode; IKEv2 folds it into `IKE_AUTH` and `CREATE_CHILD_SA`) establishes the actual IPsec SA that will encrypt traffic, protected inside the Phase 1 channel.

- **Interesting traffic**: the subnets, hosts or address ranges that should be routed into the tunnel, defined per peer so the gateway knows which traffic to encrypt versus forward normally.
- **Perfect Forward Secrecy (PFS)**: optional, and both peers must enable it. PFS performs a fresh Diffie-Hellman exchange for the Phase 2 keys instead of deriving them from the Phase 1 key material, so that compromising one Phase 2 key — or even the long-term Phase 1 key later — does not expose traffic encrypted under other session keys.
- **ESP or AH**: in practice, always ESP — it provides both confidentiality and integrity, where AH provides integrity only and cannot traverse NAT.
- **The Phase 2 proposal**: as in Phase 1, prefer **AES-256-GCM** where supported — it is an AEAD cipher, combining encryption and integrity in a single pass, which is both faster and removes an entire class of padding-oracle-style issues that separate encrypt-then-MAC constructions are exposed to. **ChaCha20-Poly1305** (RFC 7634) is the standard alternative on hardware without AES-NI acceleration.
- **SA lifetime**: shorter lifetimes force more frequent rekeying, limiting how much traffic (and how much time) any single key protects, at a small, usually negligible, CPU cost. Organizations handling especially sensitive data often shorten this well below the vendor default.

---

### References

---

- RFC 2637 — Point-to-Point Tunneling Protocol (PPTP)
- RFC 2661 — Layer Two Tunneling Protocol "L2TP"
- RFC 4301 — Security Architecture for the Internet Protocol (IPsec)
- RFC 4302 / RFC 4303 — IP Authentication Header (AH) / Encapsulating Security Payload (ESP)
- RFC 2409 — The Internet Key Exchange (IKEv1)
- RFC 7296 — Internet Key Exchange Protocol Version 2 (IKEv2)
- RFC 4555 — IKEv2 Mobility and Multihoming Protocol (MOBIKE)
- RFC 3947 — Negotiation of NAT-Traversal in the IKE
- RFC 3706 — A Traffic-Based Method of Detecting Dead IKE Peers (DPD)
- RFC 7634 — ChaCha20, Poly1305 and Their Use in the IKEv2 and IPsec
- RFC 7568 — Deprecating Secure Sockets Layer Version 3.0 (SSLv3)
- Jason A. Donenfeld, "WireGuard: Next Generation Kernel Network Tunnel," NDSS Symposium, 2017
