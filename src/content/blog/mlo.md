---
title: 'Multi-Link Operation (MLO) in Wi-Fi 7: What It Really Does'
description: 'Multi-Link Operation explained: MLDs and links, association, STR, NSTR and EMLSR, why a phone does not add two bands together, when MLO helps, field trial results, the 802.11 frames decoded byte by byte, how the Intel Linux driver decides, hostapd and OpenWrt configuration, capture filters and troubleshooting.'
pubDate: 'December 17 2026'
heroImage: '../../assets/hero/mlo.jpg'
category: 'Wi-Fi'
---

Multi-Link Operation is the headline feature of Wi-Fi 7. The box says that your phone connects on 5 GHz and 6 GHz *at the same time* and adds the speeds together.

For most phones and laptops, the second half of that sentence is wrong. They have two links, but they use **one at a time**. This is still very useful, for a different reason: when one channel is busy, the other one may be free.

My [Wi-Fi 7 post](/blog/wifi7/) gives an overview of the MLO modes. This post goes further: what is shared between links, when MLO helps and when it cannot, what a field trial measured, and how Linux decides.

---

### Before MLO: One Name, Three Networks

---

A modern access point has radios in 2.4, 5 and 6 GHz, often with one network name. To a Wi-Fi 6 client these are still three separate access points. It chooses one. To change, it must **roam**: associate again, create new keys, and lose some packets or time. See [802.11r](/blog/802_11r_fast_roaming/).

So the choice is made rarely, and it is often wrong a minute later. MLO makes the choice part of normal operation. The client is connected on several links, and it can change link for **each frame**, without a new association.

---

### One Connection, Several Links

---

A device with MLO is called a **Multi-Link Device (MLD)**:

![An access point MLD and a client MLD with separate links](../../assets/img/wifi/mlo-arch.svg)

| Shared by all links | Separate for each link |
|---|---|
| MLD MAC address, seen by the network | BSSID and station address |
| Association and authentication | Channel, width and power |
| Pairwise key | Group and Beacon keys |
| Packet sequence numbers and [Block Ack](/blog/blockack/) | Waiting for the channel, retries on air |
| IP address | Beacons, signal strength, data rate |

---

The shared sequence number is the heart of the design. A packet that failed on 5 GHz can be sent again on 6 GHz, and the receiver puts everything back in order. Older ways to use two bands, such as bonding two interfaces, could not do this.

The price is the **reorder buffer**. If one link is slow, packets from the fast link must wait for it.

---

#### How the Connection Starts

---

1. The client finds one link, in a normal Beacon. A **Multi-Link element** tells it that this AP is part of an MLD. A short list, the Reduced Neighbor Report, names the other links.
2. It may send a Multi-Link Probe Request to get the full details of all links.
3. It authenticates and associates on **one** link, and asks for the others in the same Association Request.
4. The AP accepts or rejects each link. The 4-way handshake then creates one pairwise key and brings the group keys of every link.

The section *The Messages, Byte by Byte* below shows these frames in detail.

Security is strict. MLO requires WPA3 (or Enhanced Open) with protected management frames. A network that only offers WPA2 gets no MLO. My posts on [WPA3](/blog/wpa3/) and [RSN Overriding](/blog/mrsno/) explain how an AP can offer this without losing old clients.

---

### The Modes: How Many Radios?

---

![The same two links used as a single link, EMLSR, NSTR and STR](../../assets/img/wifi/mlo-modes.svg)

---

#### STR: Two Independent Radios

---

**Simultaneous Transmit and Receive** is what the advertising describes. Both radios work independently: one can send while the other receives. Speeds really add up.

The difficulty is inside the device. A transmitter is extremely loud for a receiver a few centimetres away. If the two channels are too close, it drowns the signal. 2.4 GHz with 5 or 6 GHz is easy. High 5 GHz with low 6 GHz is hard in a small phone.

---

#### NSTR: Two Radios That Disturb Each Other

---

If the isolation is not good enough, the pair is **Non-STR**. Both links can send together, or receive together, but never mix. So the frames must start and end at the same time, which costs a lot of flexibility.

---

#### EMLSR: One Radio, Two Ears

---

**Enhanced Multi-Link Single Radio** is the cheap and common solution. The client has one full radio, usually with two chains. While it is idle, it points **one chain at each link** and listens to both.

1. The AP wins the channel on any link, and first sends a short **initial control frame** in a simple, slow format that one chain can receive.
2. The client moves both chains to that link and answers.
3. They exchange data at full speed. During this time the client is **deaf on the other link**.
4. Afterwards the client goes back to listening on both.

The move takes time, and the client announces how much. This is the field that Intel's Linux driver sends: [2]

```text
33 00     EML Capabilities
  bit 0     = 1    EMLSR supported
  bits 1-3  = 1    padding delay 32 µs (the AP makes its first frame longer)
  bits 4-6  = 3    transition delay 64 µs (to return to listening)
```

---

#### Who Has What?

---

Access points normally have one radio per band, so they can do STR. Clients are the limit. The published tests and guides I found describe today's common laptops and phones as EMLSR devices, with few exceptions. Vendors seldom print the mode on the box, so check with a capture.

---

### When Does It Help?

---

Here is a simple calculation. Two links have the same speed, and other networks occupy each of them for part of the time:

![Usable airtime for one link, EMLSR and STR](../../assets/img/wifi/mlo-gain.svg)

If each link is busy for the share $b$ of the time, one link gives you $1-b$. EMLSR can work unless **both** are busy, which is $1-b^2$. STR gives $2(1-b)$. So the gain of EMLSR over one link is simply:

$$
\frac{1-b^2}{1-b} = 1+b
$$

This small formula explains most of the confusion about MLO:

- **On a quiet channel, EMLSR gains nothing.** That is exactly where people run speed tests.
- **On a busy channel, EMLSR comes close to STR**, with half of the hardware.

Real links are not equal, so try other values:

![Usable airtime for one link, EMLSR and STR](../../assets/img/wifi/mlo-gain.svg)

<figure class="explainer" data-explainer="mlo"></figure>

Set the speed of link 2 to 25%, as with 160 MHz in 6 GHz and 40 MHz in 5 GHz. Most of the throughput gain disappears. The **waiting time** still improves, because it depends only on finding one free link.

| Link 1 busy | Link 2 busy | Average wait, one link | Average wait, two links |
|---|---|---|---|
| 30% | 30% | 0.9 ms | 0.1 ms |
| 50% | 50% | 1.5 ms | 0.4 ms |
| 70% | 70% | 2.1 ms | 0.7 ms |

---

I simulated this with neighbours that occupy the channel for 3 ms on average. It assumes that the two links are busy independently, that all free time can be used, and that the choice of link is perfect. Real results are lower.

---

#### When It Makes Latency Worse

---

The choice is *not* always perfect. Carrascosa et al. used recorded 5 GHz channel activity to simulate MLO. With two similar links, the worst delays (95th percentile) fell by nearly **ten times**. But with one quiet link and one busy link, STR was sometimes **worse** than a single link. The reason: a packet was assigned to a link *before* the countdown, and then got stuck on the busy one. [3]

---

### A Field Trial

---

In 2026 the Wireless Broadband Alliance published a trial with AT&T, Ruckus and Intel: an office, one Ruckus R770 access point and five laptops with Intel BE200 cards in EMLSR mode. [1] The 5 GHz channel was always 40 MHz wide.

| 6 GHz width | Direction | Without MLO | With MLO | Gain |
|---|---|---|---|---|
| 40 MHz | Down | 475 Mbit/s | 676 Mbit/s | +42% |
| 40 MHz | Up | 266 Mbit/s | 638 Mbit/s | +140% |
| 160 MHz | Down | 1503 Mbit/s | 1545 Mbit/s | **+3%** |
| 160 MHz | Up | 1193 Mbit/s | 1420 Mbit/s | +19% |
| 40 MHz, busy neighbour | Down | 317 Mbit/s | 558 Mbit/s | +76% |
| 160 MHz, busy neighbour | Down | 676 Mbit/s | 808 Mbit/s | +19% |

---

With a busy neighbour, one-way delay fell from 9 to 5 ms down and from 3 to 1 ms up.

The pattern agrees with the calculation: a large gain when the links are similar and busy, almost none when one link is much wider and quiet. But read the numbers with care:

- **These are totals for five laptops.** Without MLO, all downlink traffic went over 6 GHz, and the 5 GHz radio had nothing to send. With MLO, the AP could serve one laptop on 5 GHz and another on 6 GHz at the same moment. So part of the gain is *better use of the AP*, not a faster laptop. Good [steering](/blog/802_11k_v_roaming_assistance/) could win back some of it without MLO. This is my interpretation, not the report's.
- The partners sell the products, and delays were given in whole milliseconds.

---

### How a Client Decides: the Intel Linux Driver

---

"MLO connected" does not mean that two links are in use. The source of Intel's `iwlmld` driver is a rare chance to see the real rules. [2] A connected client starts with one active link, and adds the second one for EMLSR only if **all** of this is true:

| Condition | Value |
|---|---|
| Enough traffic | At least 400 packets in 5 seconds, in one direction |
| Good signal on both links | −67 dBm for 20 MHz, −64 for 40, −61 for 80, −58 for 160 |
| Main channel busy with others | At least 10% of the time (7% for 80 MHz, 5% for 160 and 320 MHz) |
| Main channel much wider than the second | More: 25% if twice as wide, 40% if four times, 50% beyond that |
| Two bands | The same band is refused, except for low and high 5 GHz |
| Bluetooth | No 2.4 GHz link while Bluetooth is active |

---

It goes back to one link if a signal falls below −72 dBm, if Beacons are missed, or if the second link carries less than 10% of the traffic. If it must leave repeatedly for the same reason, it blocks EMLSR for 5 minutes, then for 10.

Look at the third row. It is the formula above in practice: *on a quiet channel there is nothing to win, so don't try*. The listening itself costs energy and receive quality.

So if a test at night shows a single active link, the driver may be working as designed. Other vendors, and Intel's driver for Windows, can have other rules.

---

### Moving Traffic Between Links

---

Two more tools exist in the standard:

- **TID-to-Link Mapping** assigns types of traffic to links, for example voice only on 6 GHz. By default everything may use every link. The AP can also use it to empty a link before switching it off.
- **Link Reconfiguration** adds or removes links without a new association. An AP can announce that a link will disappear, with a countdown, and the clients simply continue on the others.

A sleeping client also benefits. It needs to hear the Beacons of only one link. For scheduled sleep, see [Target Wake Time](/blog/twt/).

---

### The Messages, Byte by Byte

---

This section follows one connection through its 802.11 frames. The client associates on link 1 (5 GHz) and adds link 2 (6 GHz).

![Message sequence of a multi-link connection](../../assets/img/wifi/mlo-frames.svg)

| | MLD address | Link 1, 5 GHz | Link 2, 6 GHz |
|---|---|---|---|
| Access point | `02:00:00:00:0a:00` | `…0a:01` | `…0a:02` |
| Client | `02:00:00:00:0c:00` | `…0c:01` | `…0c:02` |

---

The viewer shows nine frames in the layout of a protocol analyser. Choose a frame, then a field: its bytes are marked, and the line below gives the Wireshark field name. You can also click on a byte. The tables further down decode the important parts and explain them.

<figure class="explainer" data-explainer="packets"></figure>

You can open the same frames in Wireshark: [mlo-example.pcap](/captures/mlo-example.pcap).

These are **constructed examples, not a recording**. I built them with the same fields that hostapd and the Linux kernel write, [2] [5] and checked them with Wireshark. They are shorter than real frames: elements that have nothing to do with MLO are left out, keys and nonces are dummy values, and frames 6, 7 and 8 are shown without encryption. The field names follow the current Wireshark source; older versions name some fields differently. [7]

---

#### The Multi-Link Element

---

Almost everything that is new travels in one element. It has a common part for the device and one profile for each *other* link:

![Format of the Multi-Link element](../../assets/img/wifi/mlo-element.svg)

The type in the control field selects the use: 0 = Basic, 1 = Probe Request, 2 = Reconfiguration. Numbers of two bytes are sent with the **low byte first**, so `b0 01` is 0x01b0.

---

#### 1. Beacon: "I Am Part of an MLD"

---

Two elements matter. The **Reduced Neighbor Report** tells where the other link is:

| Bytes | Field | Meaning |
|---|---|---|
| `c9 14` | Element ID, Length | Reduced Neighbor Report (201), 20 bytes |
| `00 10` | TBTT Information Header | One neighbour, 16 bytes of information |
| `86 25` | Operating Class, Channel | 134 (6 GHz, 160 MHz), channel 37 |
| `ff` | TBTT Offset | Beacon time not known |
| `02 00 00 00 0a 02` | BSSID | Access point on link 2 |
| `1b 1b 9e 48` | Short SSID | Checksum of the network name |
| `42` | BSS Parameters | Same SSID, same physical device |
| `7f` | 20 MHz PSD | No power limit given |
| `00 02 00` | **MLD Parameters** | **MLD ID 0, link ID 2**, change count 0 |

---

MLD ID **0** means "the same MLD as me". The last three bytes are the ones that turn an ordinary neighbour into a second link.

The **Basic Multi-Link element** describes the MLD itself:

| Bytes | Field | Meaning |
|---|---|---|
| `ff 10 6b` | Element header | Multi-Link (107), 16 bytes |
| `b0 01` | Multi-Link Control | Type 0 (Basic); four optional fields follow |
| `0d` | Common Info Length | 13 bytes |
| `02 00 00 00 0a 00` | **MLD MAC Address** | The AP as one device |
| `01` | Link ID Info | This Beacon is from link 1 |
| `00` | BSS Parameters Change Count | 0 |
| `01 00` | EML Capabilities | EMLSR supported |
| `01 20` | MLD Capabilities | 0x2001: **two** links at once (the value 1 means 1 + 1), link reconfiguration supported |

---

The **change count** is a clever detail. The AP increases it when something important changes on a link, and the neighbour report carries the counts of the *other* links. So a client can listen to one Beacon and still notice that it must read new information about another link.

---

#### 2. Multi-Link Probe Request: "Tell Me Everything About Link 2"

---

| Bytes | Field | Meaning |
|---|---|---|
| `ff 09 6b` | Element header | Multi-Link, 9 bytes |
| `11 00` | Multi-Link Control | Type 1 (Probe Request), MLD ID present |
| `02 00` | Common Info | Length 2, MLD ID 0 |
| `00 02` | Per-STA Profile | Length 2 |
| `12 00` | STA Control | **Link 2, complete profile** please |

---

A Beacon has no space for the full details of every link. With this request, the client gets them all on one channel. It does not need to visit the others.

---

#### 3. Authentication: the Address Is Exchanged

---

The SAE frames look as they do in [WPA3](/blog/wpa3/), with a small Multi-Link element at the end:

| Bytes | Field | Meaning |
|---|---|---|
| `ff 0a 6b` | Element header | Multi-Link, 10 bytes |
| `00 00` | Multi-Link Control | Type 0 (Basic), no optional fields |
| `07` | Common Info Length | 7 bytes |
| `02 00 00 00 0c 00` | **MLD MAC Address** | The client as one device |

---

The frame itself is sent between the *link* addresses. But the password exchange and the keys are calculated with the **MLD addresses**. This is why one handshake is valid for all links.

---

#### 4. Association Request: "I Want Link 2 Too"

---

This is the most important frame for debugging:

| Bytes | Field | Meaning |
|---|---|---|
| `ff 20 6b` | Element header | Multi-Link, 32 bytes |
| `80 01` | Multi-Link Control | Type 0 (Basic); EML and MLD capabilities follow |
| `0b` | Common Info Length | 11 bytes |
| `02 00 00 00 0c 00` | MLD MAC Address | The client as one device |
| `33 00` | EML Capabilities | EMLSR, padding 32 µs, transition 64 µs |
| `20 20` | **MLD Capabilities** | 0x2020: **one** link at a time, traffic mapping for all types together, link reconfiguration |
| `00 10` | Per-STA Profile | Length 16 |
| `32 00` | STA Control | **Link 2**, complete profile, address present |
| `07` | STA Info Length | 7 bytes |
| `02 00 00 00 0c 02` | STA MAC Address | The client on link 2 |
| `11 00` | Capability Information | For link 2 |
| `ff 03 3b 3d 02` | Elements that differ | Here: HE 6 GHz Band Capabilities |

---

The link that carries the frame gets no profile, because the frame itself describes it. The profile lists only what is **different**: an element that is missing there has the same value as in the main frame. This is called *inheritance*. An element that does not apply to link 2 must be named in a special *Non-Inheritance* element. Errors in this part are a typical cause of failed links.

Compare the number of links at once: the AP said "two at once", the client said "one at a time". Together with the EMLSR bit, this tells you what kind of client it is.

---

#### 5. Association Response: an Answer for Each Link

---

| Bytes | Field | Meaning |
|---|---|---|
| `00 1f` | Per-STA Profile | Length 31 |
| `f2 09` | STA Control | Link 2, complete profile, five optional fields |
| `14` | STA Info Length | 20 bytes |
| `02 00 00 00 0a 02` | STA MAC Address | The AP on link 2 |
| `64 00` | Beacon Interval | 100 |
| `00 00 00 00 00 00 00 00` | TSF Offset | Clock difference to link 1 |
| `00 02` | DTIM Info | Count 0, period 2 |
| `00` | BSS Parameters Change Count | 0 |
| `11 00` | Capability Information | For link 2 |
| `00 00` | **Status Code** | **The answer for link 2: 0 = success** |
| `ff 03 3b 3d 02` | Elements that differ | Here: HE 6 GHz Band Capabilities |

---

There are **two status codes**: the normal one for link 1, and one inside each profile. An association can succeed while link 2 is refused, and then the device reports "connected" with a single link. Always open the profile.

---

#### 6. The 4-Way Handshake: Keys for All Links

---

Message 3 carries one item per link. After decryption:

| Item (KDE type) | Content | How many |
|---|---|---|
| MAC Address (3) | AP's MLD address | One |
| MLO Link (19) | Link ID, its BSSID, its security element | One per link |
| MLO GTK (16) | Link ID, group key for broadcast | One per link |
| MLO IGTK (17), BIGTK (18) | Keys that protect management frames and Beacons | One per link |

---

| Bytes | Field | Meaning |
|---|---|---|
| `dd 2b` | Element header | Vendor Specific (221), 43 bytes |
| `00 0f ac 10` | OUI, Data Type | 16 = MLO GTK |
| `11` | Key ID and Link ID | Key 1 (bits 0-1), **link 1** (bits 4-7) |
| `00 00 00 00 00 00` | Packet Number | 0 |
| `aa aa aa aa …` | GTK | 32 bytes of key |

---

The MLO Link item is a security check. The client compares the security element with the one it saw in the Beacon of *that link*. If an attacker changed a Beacon on 6 GHz to offer weaker security, the connection fails here.

---

#### 7. After the Connection: Changing the Links

---

These are frames 7, 8 and 9 in the viewer. The first two are action frames of category 37 (Protected EHT). They are encrypted, so a capture shows their content only with the keys.

**EMLSR on.** Until the client sends this, the AP must not treat it as an EMLSR client:

| Bytes | Field | Meaning |
|---|---|---|
| `25 06` | Category, Action | Protected EHT, EML Operating Mode Notification |
| `01` | Dialog Token | 1 |
| `01` | EML Control | **EMLSR mode on** |
| `06 00` | EMLSR Link Bitmap | Binary 0110: links 1 and 2 |

---

**Move all traffic to 6 GHz** (TID-to-Link Mapping Request):

| Bytes | Field | Meaning |
|---|---|---|
| `25 00 02` | Category, Action, Token | Protected EHT, TID-to-Link Mapping Request, 2 |
| `ff 13 6d` | Element header | TID-To-Link Mapping (109), 19 bytes |
| `02` | Control | Both directions |
| `ff` | Presence Indicator | A mapping for all eight TIDs follows |
| `04 00` | Link Mapping, repeated 8 times | Binary 0100: **link 2 only** |

---

**Link 1 will disappear.** Frame 9 is a normal Beacon with a Reconfiguration Multi-Link element:

| Bytes | Field | Meaning |
|---|---|---|
| `ff 0b 6b` | Element header | Multi-Link, 11 bytes |
| `02 00` | Multi-Link Control | Type 2 (Reconfiguration) |
| `01` | Common Info Length | 1 byte, so it is empty |
| `00 05` | Per-STA Profile | Length 5 |
| `41 00` | STA Control | **Link 1**, removal timer present |
| `03` | STA Info Length | 3 bytes |
| `0a 00` | **AP Removal Timer** | 10 Beacons, about one second |

---

#### 8. Data: Three Kinds of Addresses

---

| In a data frame to the client on link 2 | Address |
|---|---|
| Receiver, transmitter on air | Link addresses: `…0c:02`, `…0a:02` |
| Original sender | The real source, for example the router |
| Used for encryption | **MLD** addresses `…0c:00`, `…0a:00` |

Because the encryption uses the MLD addresses and the number sequence is shared, a lost frame can be sent again on the other link. Protected management frames are the exception: they belong to one link and use its addresses.

**Broadcast** is different. The AP sends it once on *every* link, each time with that link's group key but with the **same sequence number**. A client that listens on two links uses the number to drop the second copy.

---

#### Reading Order for a Failed Connection

---

1. Beacon: is there a Multi-Link element, and does the neighbour report show MLD ID 0?
2. Association Request: does it contain a profile for the second link? If not, the **client** decided against it.
3. Association Response: what is the status *inside* the profile? If it is not 0, the **AP** refused.
4. Message 3: is there an MLO Link item for every link?
5. Is there an EML notification? Without it, EMLSR is not in use.

Use a recent Wireshark. Version 4.2.2 reads one byte too many from the MLO GTK item and marks our frame 6 as *Malformed*. The current source has this fixed. [7]

---

### Seeing It in a Capture

---

| What | Wireshark filter |
|---|---|
| APs with MLO | `wlan.eht.multi_link.control.type == 0` |
| All links of one device | `wlan.eht.multi_link.common_info.mld_mac_address == 02:03:04:05:06:07` |
| Clients that support EMLSR | `wlan.eht.multi_link.common_info.eml_capabilities.emlsr_support == 1` |
| Number of simultaneous links | `wlan.eht.multi_link.common_info.mld_capabilities.max_simultaneous_links` |
| Client switches EMLSR on or off | `wlan.eht.eml_control.emlsr_mode` |
| Traffic mapping | `wlan.eht.tid_to_link_mapping.control` |

Look at the Association Request to learn what a client can do. The value for simultaneous links is stored **minus one**: 0 means one link at a time.

You need **one capture card per link**, with synchronised time. On a single channel, MLO traffic looks like a connection with missing packets, because the other sequence numbers were sent on the other band.

---

### Troubleshooting

---

| Symptom | Likely cause |
|---|---|
| Client connects without MLO | WPA2 or mixed mode, protected management frames are off, or the client has MLO disabled |
| Only some links are set up | Security settings differ between the bands, or the client does not support that combination |
| Two links set up, one active | Normal: little traffic, a quiet channel, or a weak second link |
| Speed test is not faster | Expected with EMLSR on a quiet channel |
| Delay is unstable with MLO | One link is much worse than the other. Remove it from the MLD and compare |
| Old devices cannot connect | The MLO network accepts only WPA3. Keep a second network name for them |
| Link drops on 5 GHz | Radar (DFS) forced a channel change on that link |
| Works with one client, not with another | Early firmware. Update both sides, and test with MLO off |

---

### Practical Advice

---

1. **Expect reliability, not double speed.** MLO is an answer to [interference](/blog/cci/), not to a slow internet line.
2. **Use two good links.** 5 and 6 GHz are the natural pair. A crowded 20 MHz channel in 2.4 GHz adds range, but it can also add delay.
3. **Make both links wide enough.** With 160 MHz and 40 MHz, the second link can rescue a voice call, not a download.
4. **Keep the cells similar.** If 6 GHz is weak where 5 GHz is strong, the client is effectively on one link.
5. **Test under load.** Make the main channel busy, then compare delay with and without MLO.
6. **Keep a normal network** for old devices and for comparison.

---

### Summary

---

1. An MLD has one association, one pairwise key and one packet sequence over several links.
2. STR uses two radios at once. EMLSR listens on two links and uses one at a time. Most clients today are EMLSR.
3. For equal links, EMLSR gains $1+b$: nothing on a quiet channel, nearly double on a very busy one.
4. A field trial measured +42% with two equal channels, but only +3% with a wide and quiet 6 GHz channel (downlink).
5. A bad second link can increase delay.
6. Intel's Linux driver uses the second link only when there is traffic, signal and a busy channel. Check `active_links`.
7. In a capture, read the Per-STA Profile in the Association Request and Response. It shows whether the client or the AP refused a link.

---

### References

---

[1] Wireless Broadband Alliance, "Wi-Fi 7 Phase 2: MLO Enterprise Field Trials Report," with AT&T, Ruckus Networks and Intel, 2026. https://tmt.knect365.com/media/82d63d8e/WBA-Wi-Fi-7-Phase2-MLO-Enterprise-Field-Trials-Report-ATT-Ruckus-Intel-v1.0.0-FInal-5da9cf04cfc8eff5bab7a5347dd30ee2.pdf \
[2] Linux kernel source (mainline, December 2026): `drivers/net/wireless/intel/iwlwifi/mld/mlo.c`, `constants.h` and `mac80211.c`; `net/mac80211/debugfs_netdev.c`. https://github.com/torvalds/linux \
[3] M. Carrascosa, G. Geraci, E. Knightly and B. Bellalta, "Wi-Fi Multi-Link Operation: An Experimental Study of Latency and Throughput," arXiv:2305.02052, 2023. https://arxiv.org/abs/2305.02052 \
[4] OpenWrt source (December 2026), `wifi-scripts` package. https://github.com/openwrt/openwrt/tree/main/package/network/config/wifi-scripts \
[5] hostapd source (snapshot 2026-12-16), `hostapd.conf`. https://w1.fi/cgit/hostap/ \
[6] IEEE Std 802.11be-2024, clause 35. I did not have the text. Field layouts follow the Linux, hostapd and Wireshark sources. \
[7] Wireshark source, `packet-ieee80211.c`, release 4.2.2 and development version of December 2026. https://github.com/wireshark/wireshark
