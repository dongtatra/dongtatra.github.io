---
title: 'Wireless Distributed System (WDS)'
description: 'How WDS links access points over the air: the 4-address frame format and how CCMP protects it, static and dynamic WDS, how a downstream AP gets into 4-address mode (Multi-AP element or first 4-address frame), broadcast handling, the Linux hostapd, nl80211 and mac80211 implementation, and a captured WDS backhaul decoded and decrypted frame by frame'
pubDate: 'Aug 20 2026'
updatedDate: 'December 23 2026'
heroImage: '../../assets/hero/wds.jpg'
category: 'Wi-Fi'
---

### Overview

---

A **Wireless Distributed System (WDS)** connects access points to each other over the air, so that they can extend one Layer 2 network without an Ethernet cable between them. The IEEE 802.11 standard calls the abstraction that joins the APs the *distribution system (DS)*. Normally the DS is a wired Ethernet backbone. With WDS, the DS itself runs over a Wi-Fi link.

In a WDS link:

* One AP, the **root (upstream) AP**, plays the **AP role**. It is connected to the wired network or to the internet.
* The other AP, the **downstream AP**, plays the **client role** on the wireless link, and serves its own clients on its own BSS (or on its wired ports).
* The two APs forward frames for the clients behind each of them, so everything sits in the same broadcast domain.

The key difference from a plain client connection is that a normal Wi-Fi station can only carry **its own** MAC address, while a WDS link must carry the MAC addresses of the *devices behind* the downstream AP. That is why WDS uses the **4-address frame format**.

The second half of this post is a capture. One root AP and two downstream APs run on Linux 7.0 with hostapd and wpa_supplicant from hostap git. One downstream AP uses the Multi-AP element and the other is a plain station in 4-address mode. Each step is shown with its frames, decrypted, and checked by a script. Nothing here is constructed.

---

### Why WDS?

---

| Need | How WDS helps |
|------|---------------|
| No cable to the extender | The extender joins the root AP wirelessly and bridges its clients. |
| Same subnet everywhere | The link is bridged at Layer 2, so clients keep their IP address when they move between APs. |
| Wireless backhaul for a mesh | Wi-Fi EasyMesh (Multi-AP) backhaul links are 4-address links between nodes (see [EasyMesh](/blog/easymesh-system/) and [prplMesh](/blog/prplmesh/)). |
| Bridging a wired segment | A wired device behind the downstream AP appears on the root's network with its own MAC address. |

The price is airtime. Each frame is sent again over the radio, so a repeater that uses a single radio for both the uplink and its own clients loses roughly half of its throughput. Using a separate radio or band for the backhaul avoids this.

---

### The 4-Address Frame Format

---

A data frame has three or four address fields. The **To DS** and **From DS** bits in the Frame Control field tell the receiver how to read them [1]:

| To DS | From DS | Meaning | Addr1 | Addr2 | Addr3 | Addr4 |
|:-----:|:-------:|---------|-------|-------|-------|-------|
| 0 | 0 | Inside one BSS without the DS: IBSS, TDLS, and every management frame | DA = RA | SA = TA | BSSID | - |
| 1 | 0 | Station to AP | BSSID (RA) | SA (TA) | DA | - |
| 0 | 1 | AP to station | DA (RA) | BSSID (TA) | SA | - |
| **1** | **1** | **AP to AP (WDS), or a mesh STA** | **RA** | **TA** | **DA** | **SA** |

---

When both bits are set, the frame needs four addresses because the **transmitter and receiver of the wireless hop** (the two APs) are different from the **original source and final destination** (the devices behind them):

* **RA** (receiver address): the radio that receives the frame on this hop, and the one that acknowledges it.
* **TA** (transmitter address): the radio that transmits it on this hop.
* **DA** (destination address): the final destination, for example a client behind the root AP.
* **SA** (source address): the original sender, for example a client behind the downstream AP.

A 3-address link cannot do this. A station sending To DS has only Address 2 for the source, and that must be its own address. If a downstream AP forwarded a client's frame as a normal station, it would have to replace the client's MAC with its own. That is what "MAC NAT" repeaters do, and it breaks anything that depends on the client's MAC address.

The figure shows a 4-address frame from the capture, byte by byte:

<div style="text-align: center;">

![Byte map of a captured 4-address QoS Data frame: Frame Control 88 43 with To DS, From DS and Protected set, the four addresses, Sequence Control, QoS Control, the CCMP header, the encrypted payload and the MIC](../../assets/img/wifi/wds-4addr-header.svg)

</div>

Three details matter in practice:

* **Header length.** The MAC header is 24 bytes with three addresses and 30 with Address 4. QoS Control adds 2 (32) and an HT Control field adds 4 (36). A parser that assumes 24 or 26 bytes reads the first 6 bytes of Address 4 as payload.
* **CCMP and GCMP cover Address 4.** The additional authenticated data (AAD) of the frame includes Address 4 when both DS bits are set [1, 12.5.3.3.3]. A changed SA therefore fails the MIC. The nonce uses Address 2 (the TA), the TID and the packet number.
* **Address 4 is not a standard negotiation.** The standard defines the frame format, but no procedure that tells an AP to expect 4-address frames from a station. Every implementation decides that for itself, which is why WDS interoperability between vendors has always been poor.

---

### Roles and Topology

---

<div style="text-align: center;">

![WDS topology: a downstream AP and a root AP joined by a 4-address link over the air, with clients behind each AP using normal 3-address frames](../../assets/technology/WDS/wds_topology.png)

</div>

* **Root / upstream AP** (WDS "AP" role): accepts the WDS link and, on Linux, creates a virtual interface for every WDS peer.
* **Downstream AP** (WDS "client" role): behaves like a station towards the root, but forwards the traffic of everything behind it.
* **Clients** on either side use normal 3-address frames on their own local BSS or wired port. Only the AP-to-AP hop is 4-address.

---

### Static (Classic) WDS and Dynamic WDS

---

There are two ways to bring a WDS link up.

| Aspect | Static / classic WDS | Dynamic WDS (4-address station) |
|--------|----------------------|----------------------------------------|
| Link setup | Both APs are configured with the other's MAC address | The downstream AP joins the root AP like a normal station |
| 802.11 authentication and association | None. Frames are exchanged directly | The normal ones: Open System or SAE authentication, then Association |
| Security | Usually none, WEP, or a static vendor-specific key | Standard WPA2 / WPA3 (PSK, SAE or 802.1X) with the 4-way handshake, and PMF |
| How the root knows it is a WDS peer | Configuration | The Multi-AP element in the Association Request, or the station's first 4-address frame |
| Peers | Fixed, listed by MAC address | Any associated station that the root allows to use 4-address mode |
| Interoperability | Poor. Pre-standard and vendor specific | Good between Linux stacks; standardized in Wi-Fi EasyMesh |
| Typical use today | Legacy equipment | Repeaters, mesh backhaul links, OpenWrt "WDS" |

---

**Dynamic WDS** is the form used by current stacks. The rest of this post is about it.

---

### How a Downstream AP Gets into 4-Address Mode

---

A downstream AP joins the root like any station: it scans, authenticates, associates and runs the 4-way handshake. Two things then have to happen. The downstream AP must start sending 4-address frames, and the root AP must accept them and treat the station as a WDS peer. There are two ways for the root to learn this, and the capture contains both:

<div style="text-align: center;">

![Two captured sequences side by side. A Multi-AP backhaul STA associates with the Multi-AP element, and hostapd creates its AP/VLAN interface right after the Association Response. A plain station with 4addr on associates without it, and hostapd creates the interface only when the kernel reports the station's first 4-address frame, a Null frame.](../../assets/img/wifi/wds-sequence.svg)

</div>

**1. The Multi-AP element (Wi-Fi EasyMesh).** A backhaul station adds the Wi-Fi Alliance Multi-AP element (vendor element `50:6f:9a`, type `0x1b`) to its Association Request, with the **Backhaul STA** flag set [2]. If the BSS is configured as a backhaul BSS, the root answers with its own Multi-AP element (Backhaul BSS flag), and the 4-address link is agreed before any data flows. hostapd creates the per-station interface right after it sends the Association Response, before the 4-way handshake. wpa_supplicant switches its own interface to 4-address mode only if the Association Response carries a Multi-AP element with the Backhaul BSS flag. Otherwise it disconnects. This is the only standardized way to ask for a WDS link.

**2. The first 4-address frame (Linux "WDS STA").** A plain station with `iw dev wlan0 set 4addr on` associates normally, without any marker. Right after association, mac80211 sends a **Null frame with To DS and From DS set**, as a hint. The root's mac80211 sees a 4-address frame from a station that is not yet on a 4-address interface, and reports it to hostapd as `NL80211_CMD_UNEXPECTED_4ADDR_FRAME`. If `wds_sta=1`, hostapd then creates the per-station interface. This works only between stacks that implement the same convention, which in practice means Linux on both sides (OpenWrt "WDS" mode is this).

Either way, the link then goes through the same steps:

1. **Scan.** The downstream AP finds the uplink SSID in a Beacon or a Probe Response. hostapd does not put the Multi-AP element in Beacons or Probe Responses, so a scan cannot tell a backhaul BSS from a normal one.
2. **Authentication.** Open System, or SAE for WPA3 (the capture uses SAE).
3. **Association.** The RSN element (and the Multi-AP element, in case 1).
4. **4-way handshake.** The EAPOL-Key frames stay **3-address** in both directions. On the station side mac80211 does this on purpose: `ieee80211_build_hdr()` builds a 4-address header for any EtherType except the control port protocol (EAPOL).
5. **4-address data.** After the handshake, every data frame in both directions has both DS bits set.
6. **Bridged forwarding.** A frame from client C1, behind the downstream AP, to client C2, behind the root AP, travels like this:
   * C1 to the downstream AP: a normal 3-address frame, or Ethernet.
   * Downstream AP to the root AP: a 4-address frame with SA = C1, DA = C2, TA = the downstream AP and RA = the root AP.
   * Root AP to C2: a normal 3-address frame, on the local BSS or the wired port.

In **classic WDS** none of steps 1 to 4 exist. The two APs already know each other's MAC address and start exchanging 4-address frames as soon as they are powered on, which is also why that link is normally unencrypted.

---

### Broadcast and Multicast over WDS

---

On a normal BSS, an AP sends a broadcast once, group-addressed, encrypted with the GTK, at a basic rate and without acknowledgement. A WDS link does not work that way. Each WDS peer has its own interface, and that interface has only one receiver, so mac80211 sends **every** frame on it as unicast to that peer: RA = the peer, DA = `ff:ff:ff:ff:ff:ff`, SA = the original sender, encrypted with the peer's PTK, acknowledged and retried like any unicast frame.

The capture shows this. The broadcast ARP request from a host behind downstream AP 2 reaches the root (frame 98). The root's bridge floods it to its other ports, and it goes out to downstream AP 1 as a separate unicast 4-address frame (frame 99), with the host's MAC still in Address 4. In the whole capture the root AP sends **no** group-addressed data frame at all. Its own BSS has no non-WDS station, and mac80211 does not send group frames on an AP interface with no station (`ieee80211_tx_h_check_assoc()`).

This is more reliable than group addressing, because each copy is acknowledged and sent at the peer's unicast rate. The cost is that a root with N WDS peers sends N copies of every broadcast, so broadcast and multicast load grows with the number of peers.

---

### Implementation on Linux

---

On Linux, hostapd and wpa_supplicant run the control plane in user space, and `cfg80211`, `mac80211` and the driver (or firmware) run the data plane. The 4-address state is the nl80211 attribute `NL80211_ATTR_4ADDR`, set on an interface by `NL80211_CMD_SET_INTERFACE`.

**On the downstream (client-role) side**, there are two options.

A plain station in 4-address mode, put into the bridge:

```
iw dev wlan1 set 4addr on
ip link set wlan1 master br-lan
wpa_supplicant -i wlan1 -b br-lan -c sta.conf
```

A station interface cannot normally be a bridge port. It can be one once it is in 4-address mode. `-b` tells wpa_supplicant to receive EAPOL on the bridge.

Or a Multi-AP backhaul station, which wpa_supplicant switches to 4-address mode itself after association:

```
# wpa_supplicant.conf, network block
multi_ap_backhaul_sta=1
multi_ap_profile=2
```

**On the root (AP-role) side**, hostapd creates one virtual interface per WDS peer:

```
# hostapd.conf
wds_sta=1          # accept 4-address stations: one AP/VLAN interface each
wds_bridge=br-lan  # bridge that those interfaces are added to
multi_ap=3         # optional: backhaul BSS (1) + fronthaul BSS (2)
multi_ap_profile=2
```

When a station becomes a WDS peer, hostapd sends `NL80211_CMD_NEW_INTERFACE` with type `AP_VLAN` and 4-address mode on. The interface is named after the BSS and the AID, like `wlan0.sta1`. hostapd then moves the station to it (`NL80211_CMD_SET_STATION` with `NL80211_ATTR_STA_VLAN`), adds it to `wds_bridge` and reports `WDS-STA-INTERFACE-ADDED` on its control interface. From then on, the bridge sees one port per downstream AP and learns the MAC addresses behind each of them there.

What happens to a 4-address frame that arrives before that? mac80211 (`ieee80211_rx_h_data()`) **drops** a 4-address data frame received on the AP interface itself, and sends the `UNEXPECTED_4ADDR_FRAME` event once per station. This is why the Null frame hint matters: it triggers the event before any real data is lost.

When a station is authorized, mac80211 also injects an **IEEE 802.2 Layer 2 Update frame** with the station's MAC as source into the station's interface. The bridge learns the station on that port and floods the frame, so switches further up learn where the station is (the old IEEE 802.11F mechanism). With WDS, that flood goes over the other WDS links too: frame 65 in the capture.

On OpenWrt the same configuration is available as `option wds '1'` on both the `ap` and the `sta` interface in `/etc/config/wireless`.

---

#### From hostapd down to the firmware

---

The sequence below shows the layers that an AP bring-up and a station connection pass through on a `mac80211` driver with offloaded firmware (here ath12k with a WCN7850 / QCN9274 firmware). A WDS peer takes exactly this path, and the new virtual interface and the new station appear in the `NEW_INTERFACE` and `NEW_STATION` steps.

<div style="text-align: center;">

![Sequence of nl80211, cfg80211, mac80211, driver and WMI firmware commands for an AP start and a station connection on ath12k](../../assets/technology/WDS/hostapd2Fw.png)

</div>

The diagram has four phases:

1. **Create the AP interface.** hostapd sends `NL80211_CMD_NEW_INTERFACE`. `cfg80211` calls `add_virtual_intf`, `mac80211` calls the driver's `add_interface`, and the driver asks the firmware to create a virtual device with `WMI_VDEV_CREATE_CMDID`.
2. **Start the AP and the Beacon.** `NL80211_CMD_START_AP` carries the Beacon template, the SSID and the channel. The driver starts the vdev (`WMI_VDEV_START_REQUEST_CMDID`), downloads the beacon template (`WMI_BCN_TMPL_CMDID`) and brings the vdev up. The firmware then sends the Beacons by itself.
3. **Station connection (Auth / Assoc).** The firmware receives the Authentication Request and passes it up through the driver, `mac80211` and `cfg80211` to hostapd as `NL80211_CMD_FRAME`. hostapd answers with its own `NL80211_CMD_FRAME` for the response. When it accepts the association, it sends `NL80211_CMD_NEW_STATION`, and the driver creates the peer in the firmware (`WMI_PEER_CREATE_CMDID`, `WMI_PEER_ASSOC_CMDID`) and authorizes it (`WMI_PEER_SET_PARAM_CMDID`).
4. **Data path.** Frames move by DMA through the HTT TX and RX rings between the driver and the firmware, and reach `mac80211` through `ieee80211_rx_napi()`.

The management plane (authentication, association, key exchange) is handled by hostapd, while the firmware sends the Beacons and the data path itself, which is how a modern driver keeps the CPU load low. For WDS, the driver must also tell the firmware that the peer uses 4-address frames: mac80211 calls the driver's `sta_set_4addr` operation, and the ath11k and ath12k drivers pass it to the firmware as a per-peer `WMI_PEER_USE_4ADDR` parameter. Firmware that builds or parses 802.11 headers itself needs this to handle the longer header.

---

### The Frames, Byte by Byte

---

The capture comes from three radios of `mac80211_hwsim` in a QEMU VM:

<div style="text-align: center;">

![Test setup: a root AP running hostapd with wds_sta and multi_ap, two downstream APs whose station interfaces run in 4-address mode, one as a Multi-AP backhaul STA and one as a plain station, and a host bridged behind each AP](../../assets/img/wifi/wds-lab.svg)

</div>

| | Setup |
|---|---|
| Kernel | Linux 7.0 (Ubuntu 7.0.0-44), `mac80211_hwsim radios=3`, regulatory domain DE |
| Software | hostapd and wpa_supplicant, hostap git 2d520a381 (22 December 2026) [3] |
| Root AP | `wlan0`, 02:00:00:00:00:00, SSID "MeshLab-bh", channel 36 (5180 MHz), WPA3-Personal (SAE, group 19, H2E), CCMP, PMF required, `wds_sta=1`, `wds_bridge=br0`, `multi_ap=3`, `multi_ap_profile=2` |
| Downstream AP 1 | `wlan1`, 02:00:00:00:01:00, wpa_supplicant with `multi_ap_backhaul_sta=1`, `multi_ap_profile=2`, bridge `br1` |
| Downstream AP 2 | `wlan2`, 02:00:00:00:02:00, `iw dev wlan2 set 4addr on` before wpa_supplicant, no Multi-AP, bridge `br2` |
| Hosts | One network namespace on each bridge, over veth: hroot 02:00:00:00:c0:01 (192.168.50.1), hext1 02:00:00:00:c1:01 (.11), hext2 02:00:00:00:c2:01 (.12) |
| Traffic | Pings in both directions between hroot and each hext: 9 echo requests, all answered |
| Analysis | Wireshark 5.0.1 [4] |

The viewer has the 11 most interesting frames. The data frames are shown **decrypted**: the Protected bit is cleared and the CCMP header and MIC removed, so Wireshark can dissect the payload. Click a frame, then a field, to see its bytes:

<figure class="explainer" data-explainer="packets" data-frames="wds"></figure>

The capture is available: [wds-example.pcap](/captures/wds-example.pcap), 110 frames, still encrypted. It contains every frame except 233 of the 234 Beacons and the 106 ACKs. Downstream AP 1 joins in frames 3 to 15 (from 4.13 s) and downstream AP 2 in frames 52 to 64 (from 14.15 s). The rest is data. 74 of the frames have both DS bits set.

---

#### Frames 9 and 10: The Multi-AP Element

---

The Association Request of downstream AP 1 (frame 9) is 217 bytes. The one of downstream AP 2 (frame 58) is 205 bytes. The other elements are the same, and the 12-byte difference is the last element:

```text
dd 0a  50 6f 9a  1b   06 01 80   07 01 02
│  │   │         │    │  │  │    │  │  └ Multi-AP Profile: 2
│  │   │         │    │  │  │    └ subelement 7: Multi-AP Profile, length 1
│  │   │         │    │  │  └ flags 0x80: bit 7 = Backhaul STA
│  │   │         │    └ subelement 6: Multi-AP Extension, length 1
│  │   │         └ OUI type 0x1b: Multi-AP
│  │   └ OUI 50:6f:9a: Wi-Fi Alliance
│  └ length 10
└ element ID 221: Vendor Specific
```

The Association Response (frame 10) carries the same element with flags `0x60`: bit 6 **Backhaul BSS** and bit 5 **Fronthaul BSS**, which is `multi_ap=3`. Bits 3 and 2 would say that Profile-1 or Profile-2 backhaul STAs are not allowed. The Association Response to downstream AP 2 (frame 59) has no Multi-AP element: hostapd adds it only for a station that sent one.

The timing in the sequence figure comes from the hostapd and wpa_supplicant debug logs, on the same clock as the capture:

| Time after frame 9 | Event |
|---|---|
| 0.29 ms | Association Response sent (frame 10) |
| 0.52 ms | hostapd, on the TX status of that response (`handle_assoc_cb()`): `Reenable 4-address WDS mode for STA 02:00:00:00:01:00`, then `NL80211_CMD_NEW_INTERFACE` for `wlan0.sta1` |
| 0.83 ms | wpa_supplicant: `nl80211: Enable 4addr mode (bridge_ifname: br1)` |
| 0.84 ms | The 4-address Null frame (frame 11) |
| 4.00 ms | `WDS-STA-INTERFACE-ADDED ifname=wlan0.sta1`; the station is moved to it |
| 4.74 ms | EAPOL-Key message 1 (frame 12) |
| 5.81 ms | Station authorized, after message 4 (frame 15) |

The WDS interface exists before the handshake starts. hostapd creates it only if all of these hold: the station sent a Multi-AP element, the BSS has the backhaul flag (`multi_ap` bit 0), `wds_sta=1`, and the association is not a WPS one.

---

#### Frames 11 and 60: The 4-Address Null Frame

---

Both downstream APs send this 30-byte frame right after association. Frame 60 in full:

```text
48 03  3c 00  02 00 00 00 00 00  02 00 00 00 02 00  02 00 00 00 00 00  40 00  02 00 00 00 02 00
FC     Dur    Address 1 (RA)     Address 2 (TA)     Address 3 (DA)     Seq    Address 4 (SA)
```

Frame Control `48 03` is type Data, subtype Null (no data), with To DS and From DS set. All four addresses are the two radios themselves. The frame carries no payload and is not encrypted. It is not a data frame from a host: it only shows the AP that this station uses 4-address frames. mac80211 sends it from two places: `ieee80211_assoc_success()` when the interface was already in 4-address mode at association (downstream AP 2), and `ieee80211_change_iface()` when it is switched later (downstream AP 1, by wpa_supplicant).

On the root, the receive path (`ieee80211_rx_h_sta_process()`) sees a 4-address Null frame from a station that is not on a 4-address interface yet, and sends `NL80211_CMD_UNEXPECTED_4ADDR_FRAME` to hostapd. For downstream AP 2 that is the only signal:

| Time after frame 58 | Event |
|---|---|
| 0.33 ms | Association Response, no Multi-AP element (frame 59) |
| 0.47 ms | 4-address Null (frame 60) |
| 1.20 ms | EAPOL-Key message 1 (frame 61) |
| 1.30 ms | hostapd: `nl80211: BSS Event 86 (NL80211_CMD_UNEXPECTED_4ADDR_FRAME)`, then `Enable 4-address WDS mode for STA 02:00:00:00:02:00` (`ieee802_11_rx_from_unknown()`) |
| 4.77 ms | `WDS-STA-INTERFACE-ADDED ifname=wlan0.sta2` |
| 5.59 ms | EAPOL-Key message 3 (frame 63). It waited about 3.4 ms while hostapd created the interface |
| 6.13 ms | Station authorized |
| 6.19 ms | Layer 2 Update frame to downstream AP 1 (frame 65) |

For downstream AP 1 the same event arrived 4.8 ms after its association. The Null frame came in before the station had been moved to `wlan0.sta1`. hostapd ran the enable step again, which changed nothing because the interface already existed. If the root had `wds_sta=0`, downstream AP 2 would still associate and complete the handshake, but every 4-address data frame it sends would be dropped.

---

#### Frames 12 to 15: The Handshake Stays 3-Address

---

The 4-way handshake is ordinary WPA3-Personal: SAE (frames 5 to 8, status 126 = hash-to-element, group 19), then four EAPOL-Key frames. Frame 12 has Frame Control `88 02` (From DS only) and frame 13 `88 01` (To DS only), although downstream AP 1 had switched to 4-address mode 4.3 ms before message 2. mac80211 keeps the control port (EAPOL) out of 4-address mode, so the authenticator always finds the supplicant where it expects it. In the capture, `eapol` and `wlan.fc.type == 2 && wlan.fc.ds != 3` select the same 8 frames.

---

#### Frames 38 and 40: Hosts Behind the APs

---

From frame 16 on, every data frame has both DS bits set. Decrypted (see [Checking It Yourself](#checking-it-yourself)), frames 38 to 41 are the first ping from hext1 to hroot:

| Frame | RA (Addr1) | TA (Addr2) | DA (Addr3) | SA (Addr4) | Payload |
|---|---|---|---|---|---|
| 38 | root 00:00 | AP 1 01:00 | ff:ff:ff:ff:ff:ff | hext1 c1:01 | ARP: who has 192.168.50.1? |
| 39 | AP 1 01:00 | root 00:00 | hext1 c1:01 | hroot c0:01 | ARP: 192.168.50.1 is at 02:00:00:00:c0:01 |
| 40 | root 00:00 | AP 1 01:00 | hroot c0:01 | hext1 c1:01 | ICMP echo request |
| 41 | AP 1 01:00 | root 00:00 | hext1 c1:01 | hroot c0:01 | ICMP echo reply |

RA and TA are always the two radios. DA and SA are always the hosts, whose MAC addresses never appear in a 3-address field. The root's bridge learned them from Address 4. At the end of the run, `bridge fdb show br br0` lists `02:00:00:00:c1:01` and `02:00:00:00:01:00` on port `wlan0.sta1`, and `02:00:00:00:c2:01` and `02:00:00:00:02:00` on `wlan0.sta2`.

Frame 38 is a broadcast in an acknowledged unicast frame: its DA is `ff:ff:ff:ff:ff:ff`, but its RA is the root AP. From station to AP, that is normal: a station sends everything to its AP. The other direction is frames 98 and 99. The broadcast ARP from hext2 comes in from downstream AP 2 (frame 98), and the root sends it on to downstream AP 1 as a unicast frame with RA = 02:00:00:00:01:00, PN 29 of that link's PTK, and SA still hext2.

---

#### Frame 65: A Layer 2 Update Over the Backhaul

---

At 6.19 ms after downstream AP 2's Association Request, the root sends downstream AP 1 a 4-address frame with DA `ff:ff:ff:ff:ff:ff` and SA `02:00:00:00:02:00`, downstream AP 2's own address. Its decrypted payload is six bytes:

```text
00 01 af 81 01 00
│  │  │  └──┴──┴ XID information: format 0x81, Type 1 LLC, receive window 0
│  │  └ control 0xaf: XID response
│  └ SSAP 0x01: null SAP, response
└ DSAP 0x00: null SAP
```

This is the IEEE 802.2 XID frame that `cfg80211_send_layer2_update()` (`net/wireless/util.c`) builds when a station becomes authorized. mac80211 injects it into `wlan0.sta2` as if downstream AP 2 had sent it, the bridge learns 02:00:00:00:02:00 on that port and floods the broadcast to every other port, and one of those ports is the WDS link to downstream AP 1. Downstream AP 1's bridge `br1` learns from it too. The frame has no LLC/SNAP header (it is a length-encoded 802.3 frame), and Wireshark 5.0.1 decodes it starting two bytes late, with wrong values. The viewer labels these six bytes from the kernel source.

---

#### Checking It Yourself

---

[wds-decrypt.py](/captures/wds-decrypt.py) reads the capture, derives both PTKs, checks the handshakes and decrypts every 4-address data frame. It needs only the `cryptography` package:

```text
downstream AP 1 (Multi-AP backhaul STA) 02:00:00:00:01:00: handshake in frames 12, 13, 14, 15
  M2 MIC (AES-CMAC with the KCK): valid
  M3 MIC (AES-CMAC with the KCK): valid
  M4 MIC (AES-CMAC with the KCK): valid
  TK a922ec5a4220199108ed78e6153b4260
downstream AP 2 (plain STA, iw 4addr on) 02:00:00:00:02:00: handshake in frames 61, 62, 63, 64
  ...
frame  DS  RA                 TA                 DA                 SA                 PN  payload
   38  11  02:00:00:00:00:00  02:00:00:00:01:00  ff:ff:ff:ff:ff:ff  02:00:00:00:c1:01  12  ARP request: who has 192.168.50.1? tell 192.168.50.11
   39  11  02:00:00:00:01:00  02:00:00:00:00:00  02:00:00:00:c1:01  02:00:00:00:c0:01  12  ARP reply: 192.168.50.1 is at 02:00:00:00:c0:01
   40  11  02:00:00:00:00:00  02:00:00:00:01:00  02:00:00:00:c0:01  02:00:00:00:c1:01  13  IPv4 ICMP echo request 192.168.50.11 -> 192.168.50.1
   ...
   65  11  02:00:00:00:01:00  02:00:00:00:00:00  ff:ff:ff:ff:ff:ff  02:00:00:00:02:00  19  not LLC/SNAP
   ...
   99  11  02:00:00:00:01:00  02:00:00:00:00:00  ff:ff:ff:ff:ff:ff  02:00:00:00:c2:01  29  ARP request: who has 192.168.50.1? tell 192.168.50.12
ALL OK
```

The CCMP decryption checks each frame's MIC, and the AAD it uses includes Address 4. A wrong SA in any frame would fail. The PMKs come from SAE, so they **cannot be computed from the capture**, even with the password ("backhaul-secret-7f3a"). The script contains the two PMKs from wpa_supplicant's debug log (`-K`, line `SAE: PMK`). For Wireshark, add each PMK as a key of type `wpa-psk` under Preferences, Protocols, IEEE 802.11, and enable decryption. Wireshark 5.0.1 then decrypts the 4-address frames too. `python3 wds-decrypt.py wds-example.pcap out.pcap` writes a decrypted copy, which is what the viewer shows.

---

#### Display Filters

---

Each filter was tested on the capture with Wireshark 5.0.1:

| What | Filter | Frames |
|---|---|---|
| All 4-address frames | `wlan.fc.ds == 3` | 74: every data frame from 11 on, except the 8 EAPOL frames |
| Frames with a Multi-AP element | `wlan.tag.oui == 0x506f9a && wlan.tag.vendor.oui.type == 0x1b` | 9, 10 |
| A station asking for a backhaul link | `wps.ext.multi_ap.backhaul_sta == 1` | 9 |
| An AP offering a backhaul BSS | `wps.ext.multi_ap.backhaul_bss == 1` | 10 |
| Association Requests without Multi-AP | `wlan.fc.type_subtype == 0x00 && !(wlan.tag.vendor.oui.type == 0x1b)` | 58 |
| The 4-address Null hint | `wlan.fc.type_subtype == 0x24 && wlan.fc.ds == 3` | 11, 60 |
| Broadcasts carried as 4-address unicast | `wlan.fc.ds == 3 && wlan.da == ff:ff:ff:ff:ff:ff` | 38, 65, 98, 99 |
| Data frames that are not 4-address | `wlan.fc.type == 2 && wlan.fc.ds != 3` | 12 to 15, 61 to 64 (EAPOL) |
| Traffic of one host behind a WDS link | `wlan.sa == 02:00:00:00:c1:01` | 27, 38, 40, 42, 45, 47, 50, 75 |
| AP 2's traffic relayed to AP 1 | `wlan.fc.ds == 3 && wlan.ra == 02:00:00:00:01:00 && wlan.sa == 02:00:00:00:02:00` | 65, 69, 73, 77, 86, 88, 91, 97 |

The Multi-AP fields are named `wps.ext.multi_ap*` because Wireshark shares the dissector with the WPS vendor extension that carries the same flags. `wlan.sa` and `wlan.da` work on 4-address frames without decryption, because the addresses are never encrypted: anyone in range can map which hosts sit behind which repeater.

---

### Security

---

* **Static WDS** is normally unencrypted, or protected only by a static or vendor-specific key. Anyone who knows the peer MAC addresses can inject frames.
* **Dynamic WDS** uses the normal WPA2 or WPA3 mechanisms. The downstream AP authenticates with a PSK, SAE or 802.1X, the 4-way handshake derives a PTK, and the link is encrypted like any station link. In the capture, every 4-address data frame is CCMP-protected with the peer's PTK, including the broadcasts.
* **Treat the downstream AP as a trusted device.** The root accepts any SA in Address 4 from an authenticated WDS peer. A compromised repeater can therefore send frames as any MAC address and poison the bridge's forwarding table. CCMP proves only which radio sent the frame, not which host.
* **Separate the backhaul.** EasyMesh uses a dedicated backhaul BSS, often hidden, with its own credentials, and `multi_ap=1` (backhaul only) refuses normal clients. Only a station with the Multi-AP element can use it. With `multi_ap=3`, as in the capture, the same BSS serves both.
* **Use PMF and WPA3** where both APs support them. The capture uses SAE with PMF required. The Action frames after each handshake (17, 18, 20, 21 for downstream AP 1) are robust management frames, so they are encrypted with the same PTK.
* **The MAC addresses are visible.** RA, TA, DA and SA are not encrypted, so the capture reveals the topology behind each repeater to any listener.

---

### Troubleshooting

---

| Symptom | Likely cause | Check |
|---|---|---|
| Downstream AP associates, then disconnects at once | Multi-AP backhaul STA, but the BSS is not a backhaul BSS, so the Association Response has no Multi-AP element or no Backhaul BSS flag. wpa_supplicant logs `AP does not include valid Multi-AP element` or `AP doesn't support backhaul BSS` and deauthenticates | `multi_ap` on the root must include bit 0 (1 or 3) |
| Associated and authorized, but no traffic from hosts behind the repeater | The root drops 4-address data frames received on the AP interface itself (`wds_sta=0`, or the interface was not created) | hostapd log for `UNEXPECTED_4ADDR_FRAME` and `WDS-STA-INTERFACE-ADDED`; `iw dev` should list `wlan0.staN` with `4addr: on` |
| Interface created, but hosts get no IP address | The `wlan0.staN` interface is not in the bridge | `wds_bridge` in hostapd.conf; `bridge link` |
| Repeater cannot put its station interface in a bridge | Bridging a station interface needs 4-address mode | `iw dev wlan1 set 4addr on` before adding it, or the Multi-AP path |
| Downstream AP never completes the handshake when bridged | wpa_supplicant does not see EAPOL, which arrives on the bridge | Start wpa_supplicant with `-b <bridge>` |
| Works between two Linux APs, not with another vendor | The 4-address Null hint and `wds_sta` are a Linux convention, not a standard | Use EasyMesh (Multi-AP element) on both sides, or the same firmware |
| Broadcast storm, or MAC addresses flapping between ports | A second path (another WDS link, or Ethernet) creates a Layer 2 loop | Use one path per pair of APs, or enable STP on the bridges (see [STP](/blog/spanning_tree_protocol/)) |
| Multicast video or many broadcasts load the backhaul | Each WDS peer gets its own unicast copy | Count peers × multicast rate; use IGMP/MLD snooping on the bridge |
| Wi-Fi 7 backhaul STA cannot use 4-address mode | mac80211 refuses 4-address mode on an MLD station interface (`ieee80211_change_iface()`: "no support for 4-addr MLO yet") | Use a single-link association for the backhaul station on Linux 7.0 |
| Throughput about half on a single-radio repeater | The same radio carries every frame twice | A dedicated radio or band for the backhaul |
| A 4-address frame is decoded with wrong payload | A tool assumes a 24- or 26-byte header | Header is 30 bytes, 32 with QoS, 36 with +HTC |

---

### WDS, EasyMesh and 802.11s

---

* **WDS** is a Layer 2 bridge between APs. It carries 4-address frames, but defines no routing, topology discovery or path selection.
* **EasyMesh (Multi-AP)** adds a management layer on top: a controller, agents, onboarding, topology and steering over IEEE 1905.1. Its backhaul station uses the Multi-AP element shown above and runs in 4-address mode, so a wireless EasyMesh backhaul is a WDS link. See [EasyMesh](/blog/easymesh-system/) and [prplMesh](/blog/prplmesh/).
* **IEEE 802.11s** is a different design. Its individually addressed data frames also set both DS bits, but they add a Mesh Control field with up to two more addresses and a TTL, and paths are chosen by HWMP. A mesh STA does not associate, so neither the Multi-AP element nor `wds_sta` applies.

---

### Summary

---

1. A WDS link joins two APs over the air and carries traffic for the devices behind them, using the **4-address frame format**: To DS = 1, From DS = 1, with RA, TA, DA and SA. CCMP includes Address 4 in its AAD.
2. **Static WDS** is configured by MAC address and has no authentication. **Dynamic WDS** uses the normal association procedure and standard WPA security, and is the form in use today.
3. The standard defines no procedure to request 4-address mode. Wi-Fi EasyMesh uses the **Multi-AP element** (Backhaul STA in the request, Backhaul BSS in the response). Linux also accepts a station whose **first 4-address frame**, a Null frame, triggers `NL80211_CMD_UNEXPECTED_4ADDR_FRAME`.
4. On Linux, hostapd with `wds_sta=1` creates one `AP_VLAN` interface per WDS peer and adds it to the bridge. The EAPOL handshake stays 3-address, and all data afterwards is 4-address.
5. Broadcasts to WDS peers are sent as acknowledged, encrypted unicast, one copy per peer.
6. A repeater that shares one radio between uplink and clients loses about half of its throughput, so use a separate radio or band where you can.

---

### References

---

[1] IEEE Std 802.11-2020, clause 9.3.2.1 (address fields of data frames), 12.5.3.3 (CCMP: AAD and nonce construction). https://standards.ieee.org/ieee/802.11/7028/ \
[2] Wi-Fi Alliance, Wi-Fi EasyMesh Specification (Multi-AP element, backhaul STA and backhaul BSS). https://www.wi-fi.org/discover-wi-fi/wi-fi-easymesh \
[3] hostap git, commit 2d520a381 (22 December 2026), used for the capture: `src/ap/ieee802_11.c` (`handle_assoc_cb`, `ieee802_11_rx_from_unknown`, `check_multi_ap`), `wpa_supplicant/events.c` (`multi_ap_process_assoc_resp`, `multi_ap_set_4addr_mode`), `hostapd/hostapd.conf` (`wds_sta`, `wds_bridge`, `multi_ap`). https://w1.fi/cgit/hostap/ \
[4] Wireshark 5.0.1, IEEE 802.11, EAPOL and LLC dissectors. https://www.wireshark.org \
[5] Linux 7.0: `net/mac80211/tx.c` (`ieee80211_build_hdr`, `ieee80211_tx_h_check_assoc`), `net/mac80211/rx.c` (`ieee80211_rx_h_sta_process`, `ieee80211_rx_h_data`), `net/mac80211/mlme.c` (`ieee80211_send_4addr_nullfunc`), `net/mac80211/cfg.c` (`ieee80211_change_iface`), `net/mac80211/sta_info.c`, `net/wireless/util.c` (`cfg80211_send_layer2_update`). https://git.kernel.org/pub/scm/linux/kernel/git/torvalds/linux.git \
[6] Linux Wireless documentation, "iw": 4-address mode and `iw dev <dev> set 4addr on`. https://wireless.docs.kernel.org/en/latest/en/users/documentation/iw.html
