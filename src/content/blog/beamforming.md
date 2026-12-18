---
title: 'Beamforming in Wi-Fi: Sounding, Steering and Nulls'
description: 'How Wi-Fi beamforming really works: why it is not a searchlight, how sounding and compressed feedback work bit by bit, the 802.11 frames decoded byte by byte, how many dB it gives, why it can make a 2x2 link worse, why MU-MIMO nulls fail after a few millimetres, the FCC power rules, and how to check it on Linux.'
pubDate: 'December 16 2026'
heroImage: '../../assets/hero/beamforming.jpg'
category: 'Wi-Fi'
---

Beamforming is usually drawn as a searchlight: the AP turns a beam of radio toward your phone. That picture is wrong indoors, and it leads to wrong expectations. A Wi-Fi AP does not know where your phone is. It knows a matrix of complex numbers, and it chooses its antenna phases so that everything the room does to the signal, reflections included, adds up at your antenna.

This post explains how the AP obtains that matrix, what it does with it, how many dB to expect, and where the gain disappears. For streams, diversity and MIMO basics, start with [MIMO](/blog/mimo/). [Information Theory](/blog/information_theory/) covers the capacity side.

---

### A Focus Point, Not a Searchlight

---

Take one transmitting antenna and a client. The signal arrives over many paths, and the sum is one complex number $h$ per subcarrier: an amplitude and a phase. With $N$ antennas there are $N$ such numbers. If all antennas send the same signal, the $N$ copies arrive with unrelated phases. Sometimes they add, sometimes they cancel.

If the transmitter knows the numbers, it can undo the phases before sending:

$$
\mathbf{w} = \frac{\mathbf{h}^*}{\lVert \mathbf{h} \rVert}
\qquad\Rightarrow\qquad
\text{received power} = \lVert \mathbf{h} \rVert^2
$$

This is **maximum ratio transmission**. At the same total power it delivers on average $N$ times the power of one antenna, which is $10 \log_{10} N$ dB: 3 dB for two antennas, 6 dB for four, 9 dB for eight.

Nothing here mentions a direction. In free space the same formula does produce a beam. In a room it produces a complicated field that happens to be strong at one point. The demo shows this with an array and two reflecting walls. Drag the clients, and press **Sound** to measure the channel again.

![Field strength for a four-antenna array with fixed phases, beamformed to client A, and beamformed to A with a null at B](../../assets/img/wifi/bf-field.png)

<figure class="explainer" data-explainer="beam"></figure>

Three things are worth noticing:

- **With fixed phases, good and bad spots are a few centimetres apart.** This is ordinary multipath fading.
- **Beamforming to A does not leave B in silence.** Other places get strong signal too. Beamforming is not a privacy or interference-control feature by itself.
- **The null is far more fragile than the beam.** Move B slightly and it hears A's signal again. This decides the fate of MU-MIMO, as we will see.

---

### Four Things Called Beamforming

---

| Name | What it does | Needs the client's help? |
|---|---|---|
| **Smart or switched antennas** | Select one of several physical antenna patterns | No |
| **Implicit beamforming** | The AP measures the client's uplink frames and assumes the downlink is the same | No |
| **Explicit beamforming (SU)** | The client measures the downlink and reports it | Yes |
| **MU-MIMO precoding** | Explicit feedback from several clients, used to place nulls as well as beams | Yes |

---

The radio channel itself is reciprocal, so implicit beamforming sounds ideal. The *hardware* is not. The AP's transmit chain and receive chain have different phases and gains, so the AP must calibrate them against each other, and errors reduce the gain. Implicit beamforming also learns only from the antennas the client actually transmits with. Its advantage is that it works with old clients.

802.11n defined several kinds of feedback, and vendors chose different ones, so it rarely worked between brands. 802.11ac kept exactly one: explicit, with a Null Data Packet and compressed feedback. 802.11ax and 802.11be build on it. The rest of this post is about that method.

---

### Sounding: How the AP Learns the Channel

---

The AP is the **beamformer** and the client is the **beamformee**. One sounding has three frames:

1. **NDP Announcement (NDPA).** A control frame that says "a sounding is coming, and these clients should answer". It carries a dialog token and, for each client, its AID and the kind of feedback wanted (SU or MU).
2. **Null Data Packet (NDP).** A frame with a preamble and no data. Its training fields let the client measure the path from *every* AP antenna to each of its own.
3. **Compressed Beamforming report.** The client answers after a SIFS.

![Sounding sequences for one client and for several clients](../../assets/img/wifi/bf-sounding.svg)

With several clients, 802.11ac polls them one by one with a **Beamforming Report Poll**. 802.11ax replaces the polls with one Trigger frame, and the clients answer in parallel using OFDMA.

The client has no time to think: the report must start one SIFS, 16 µs, after the NDP (or the poll) ends. This is why beamforming lives in hardware, and why the host CPU never sees most of it.

---

#### What the Client Sends Back

---


The client does not return the channel matrix $\mathbf{H}$. It computes the singular value decomposition

$$
\mathbf{H} = \mathbf{U}\,\boldsymbol{\Sigma}\,\mathbf{V}^H
$$

and returns only $\mathbf{V}$, the part the transmitter needs. The AP uses $\mathbf{V}$, or something derived from it, as its steering matrix.

Sending $\mathbf{V}$ as plain complex numbers would be large, and the standard exploits its structure. The columns of $\mathbf{V}$ are orthonormal, so the matrix can be broken into a sequence of rotations described by two kinds of angles. **φ** gives relative phases between antennas, and **ψ** gives how amplitude is divided among them. The number of angles depends on the matrix size, $N_r$ rows (AP antennas sounded) by $N_c$ columns (streams):

| $N_r \times N_c$ | 2x1 or 2x2 | 4x1 | 4x2 | 8x2 |
|---|---|---|---|---|
| Angles per subcarrier | 2 | 6 | 10 | 26 |

---

The angles are quantised with few bits. MU feedback uses more, because a null needs more precision than a beam: [1]

| Feedback | Codebook 0 (ψ, φ) | Codebook 1 (ψ, φ) |
|---|---|---|
| SU | 2, 4 bits | 4, 6 bits |
| MU | 5, 7 bits | 7, 9 bits |

---

![Layout of the VHT compressed beamforming report, the MIMO Control field, and the angles for a 4x2 matrix](../../assets/img/wifi/bf-report.svg)

The report also carries an average SNR for each stream, one octet each, decoded as value / 4 + 22 dB. MU reports add a **Delta SNR** per subcarrier group, so the AP can see which parts of the channel are weak. [1]

---

#### A MIMO Control Field, Decoded

---

The three octets `99 86 14`, read as the little-endian value `0x148699`:

| Bits | Field | Value |
|---|---|---|
| 0-2 | Nc Index | 1: Nc = **2** columns |
| 3-5 | Nr Index | 3: Nr = **4** rows |
| 6-7 | Channel Width | 2: 80 MHz |
| 8-9 | Grouping | 2: Ng = 4, one report per 4 subcarriers |
| 10 | Codebook Information | 1: codebook 1 |
| 11 | Feedback Type | 0: SU, so ψ has 4 bits and φ 6 bits |
| 12-14 | Remaining Feedback Segments | 0: no segments left |
| 15 | First Feedback Segment | 1: this is the first |
| 18-23 | Sounding Dialog Token Number | 5 |

---

The size of the report follows directly. At 80 MHz with Ng = 4, a VHT report covers 62 subcarriers, each with 5 φ and 5 ψ angles: 62 × (5 × 6 + 5 × 4) = 3,100 bits, plus two SNR octets, or **390 octets**.

---

#### What It Costs

---


Reports grow quickly with antennas, width and precision. These sizes use codebook 1 and the 802.11ac subcarrier tables:

| Configuration | SU, Ng = 4 | SU, Ng = 1 | MU, Ng = 1 |
|---|---|---|---|
| 2x2, 80 MHz | 80 octets | 295 octets | 592 octets |
| 4x2, 80 MHz | 390 octets | 1,465 octets | 2,464 octets |
| 4x2, 160 MHz | 777 octets | 2,927 octets | 4,926 octets |
| 8x2, 160 MHz | 2,017 octets | 7,607 octets | 12,414 octets |

---

Add the NDPA, the NDP, the gaps and the preambles, and I estimate 200 to 300 µs for one single-user sounding with a 390-octet report. Repeated every 10 ms, that is 2 to 3% of the airtime *for each client*, and nobody else on the channel can use it.

So there is a balance. Sounding rarely saves airtime but leaves the AP with old information, and sending very long frames after one sounding has the same problem. Yu and Kim analysed this for 802.11ac and showed that the best frame length depends on how fast the channel changes. [7]

---

### How Many dB Do You Really Get?

---

The textbook answer is $10 \log_{10} N$. The practical answer depends on the number of streams, and this is the most misunderstood part of beamforming. I ran a small simulation: random rich-scattering channels, perfect channel knowledge, and the same total power with and without beamforming.

---

#### One Stream

---

| AP x client | Average gain | Gain at the median | Gain in the worst 10% of spots |
|---|---|---|---|
| 2x1 | 3.0 dB | 3.8 dB | 7.1 dB |
| 4x1 | 6.0 dB | 7.3 dB | 12.3 dB |
| 4x2 | 4.9 dB | 5.5 dB | 8.2 dB |
| 8x2 | 7.4 dB | 8.1 dB | 11.5 dB |

---

The last column is the useful one. Beamforming helps bad spots much more than average ones, because it fills fading holes as well as adding power. A client with two receive antennas gains less, since receive combining has already filled some of those holes. Real channels with a line of sight, wide bandwidth and quantised feedback give less than this.

---

#### Two Streams: When Beamforming Hurts

---

Now let the AP send two streams to a two-antenna client, and compare beamforming with sending without channel knowledge:

| AP x client | Weaker stream | Stronger stream | Gap between streams with beamforming |
|---|---|---|---|
| **2x2** | **−1.1 dB** | +4.7 dB | 9.6 dB |
| 3x2 | +3.3 dB | +6.2 dB | 6.8 dB |
| 4x2 | +5.6 dB | +7.4 dB | 5.6 dB |
| 8x2 | +10.2 dB | +10.0 dB | 3.6 dB |

---

Look at the first row. With as many streams as AP antennas there is no spare antenna to provide gain. The AP can only redistribute quality between streams, and it makes the strong one stronger and the weak one weaker. This is not bad luck with the random channels: with a linear zero-forcing receiver, the weakest singular value can never beat the weaker unsteered stream, and in 40,000 trials it never did.

From 802.11ac to Wi-Fi 7, **all streams to one user share the same MCS**, so the weaker stream sets the rate. The strong stream's extra SNR is wasted.

Driver authors know this. In some antenna combinations the Linux `mt7915` driver tells its firmware to answer a sounding with an identity matrix, which means "do not steer": [2]

```c
/* reply with identity matrix to avoid 2x2 BF negative gain */
bfee->fb_identity_matrix = (nrow == 1 && tx_ant == 2);
```

Wi-Fi 8 (802.11bn) is working on unequal modulation across streams, which would let a 2x2 link use that gap instead of wasting it.

Here `nrow == 1` means the other side sounds with two antennas. `tx_ant` is the driver's own number of chains *minus one*, so although the comment says 2x2, the condition as written matches a device with three chains. I have not tested which was intended, but the reason given in the comment is the effect in the table above.

**The rule to remember:** beamforming gain comes from AP antennas *beyond* the number of streams. A 4x4 AP serving two-stream phones is the sweet spot. A 2x2 AP serving two-stream phones gains nothing, except when it drops to one stream at the edge of coverage.

---

### Movement: Why MU-MIMO Is So Fragile

---

Feedback describes the past. Between the sounding and the data, the client moves, and at 5.5 GHz one wavelength is only 54.5 mm. The following simulation shows a 4-antenna AP, with the channel ageing as the client moves:

![Single-user gain and multi-user SINR against the distance moved since the last sounding](../../assets/img/wifi/bf-aging.svg)

**Single-user beamforming degrades gently.** After 5 mm the 6 dB gain is still 5.5 dB, and at 10 mm it is about 4 dB.

**MU-MIMO collapses.** Its SINR depends on each client sitting in a null of the other's signal. Starting from 31 dB, it is 26 dB after 1 mm, 13 dB after 5 mm, and 6 dB after 10 mm. A person walking at 1 m/s covers 10 mm in 10 ms.

That is the main reason MU-MIMO looks so good in a lab, with clients fixed on tables, and so ordinary in an office. To be useful it needs stationary clients, recent feedback, enough AP antennas, and data queued for several clients at the same time. The AP must also split its power between them.

A recent measurement study fits this picture. Its authors tested whether frames from commercial APs were really steered as they should be. For one 802.11ac AP, 79 to 100% of the frames marked as beamformed passed the test in captures with the client standing still, but only 65 to 74% when the client was walking. [3]

---

### The Power Rules

---

Regulators count beamforming as antenna gain, so the array gain is not always free.

**5 GHz (FCC).** The conducted power limits in §15.407 assume an antenna gain of up to 6 dBi. Above that, power must be reduced by the full excess, dB for dB, except for fixed point-to-point links. [4] Take an AP with four 4 dBi antennas:

$$
4 \text{ dBi} + 10 \log_{10} 4 = 10 \text{ dBi} \quad\Rightarrow\quad \text{reduce power by } 4 \text{ dB}
$$

If that AP was already at the maximum, 6 dB of array gain leaves only about 2 dB of extra radiated power.

**2.4 GHz (FCC).** §15.247 has a friendlier rule for systems that steer beams to individual receivers: 1 dB of reduction for every 3 dB above 6 dBi. It also defines the gain to use, 10 log(number of elements) plus the gain of the best element, and accepts a lower value if it is justified, for example by coherence loss. [4]

**6 GHz indoor.** The limit for a low-power indoor AP is on *radiated* density, 5 dBm EIRP per MHz. [4] An AP already at that limit cannot add a single dB in the direction of the client. Europe also limits radiated power, with the beamforming gain included.

This does not make beamforming useless under a power limit. It still fills fading holes, and it still allows MU-MIMO. It also applies without restriction when the AP is *below* the limit, which is common with high MCS rates, where the power amplifier backs off. But it explains why range at the legal limit improves less than the antenna count suggests.

---

#### Why It Does Not Extend Coverage Much

---

Beacons, broadcasts and the legacy part of every preamble are not beamformed, because they must reach everyone. The network appears and disappears at the same distance as before. The uplink is usually the weaker direction as well, because a phone transmits with less power than an AP. Expect beamforming to raise rates at medium range, not to add a room.

---

### Who Can Do What: Capabilities

---

| Capability | Meaning |
|---|---|
| **SU Beamformer** | Can sound and steer |
| **SU Beamformee** | Can measure an NDP and send a report |
| **MU Beamformer / Beamformee** | The same for MU-MIMO |
| **Sounding Dimensions** | How many antennas the beamformer uses in the NDP, minus 1 |
| **Beamformee STS** | How many the beamformee can measure, minus 1 |

---

The last two matter in practice. The AP can sound only `min(sounding dimensions, beamformee STS)` antennas, and that is exactly how `mt7915` computes it. [2] An 8-antenna AP with a client that can measure 4 gets the gain of 4. The AP may spread those 4 over its 8 antennas with a fixed mapping, but the client never sees the individual chains.

802.11ax improved this by requiring every beamformee to support at least 4. It also uses wider subcarrier grouping (Ng = 4 or 16) to keep reports small, since its subcarriers are four times closer together. 802.11be announces these numbers separately for 80, 160 and 320 MHz.

---

### Beamforming on Linux

---

#### Configuration

In hostapd, the VHT flags go into `vht_capab`, while HE and EHT have their own options: [5]

```ini
# 802.11ac
vht_capab=[SU-BEAMFORMER][SU-BEAMFORMEE][MU-BEAMFORMER][SOUNDING-DIMENSION-4][BF-ANTENNA-4]

# 802.11ax
he_su_beamformer=1
he_su_beamformee=1
he_mu_beamformer=1

# 802.11be
eht_su_beamformer=1
eht_su_beamformee=1
eht_mu_beamformer=1
```

The HE and EHT options default to 0 in plain hostapd, which surprises people who write the file by hand. OpenWrt enables them all by default when the hardware supports them. To turn MU-MIMO off for a test, while keeping single-user beamforming: [6]

```bash
uci set wireless.radio1.mu_beamformer='0'
uci set wireless.radio1.he_mu_beamformer='0'
uci set wireless.radio1.eht_mu_beamformer='0'
uci commit wireless && wifi reload
```

hostapd also has `use_sta_nsts=1`, a workaround for clients that misbehave when the AP announces more antennas than they support.

---

#### Checking That It Works

---

```bash
iw phy | grep -i beamform                                # what the hardware offers
cat /sys/kernel/debug/ieee80211/phy0/mt76/tx_stats       # mt76: what really happens
```

On `mt7915`, the second command shows the number of PPDUs sent with implicit (iBF) and explicit (eBF) beamforming, the feedback reports received by standard (HE, VHT, HT), and the bandwidth, Nc and Nr of the feedback. [2] If eBF stays at zero while traffic flows to a capable client, sounding is not working.

The same driver can do implicit beamforming for HT and VHT clients. It is controlled by the `implicit_txbf` file in the same directory, and clients must reconnect for a change to take effect. For HE clients it uses explicit beamforming only. [2]

---

### The Messages, Byte by Byte

---

This section follows two soundings by an AP with four antennas. First it sounds client 5 alone, in the Wi-Fi 5 way. Then it sounds clients 5 and 6 together, in the Wi-Fi 6 way. Both clients have two antennas.

![Messages of a Wi-Fi 5 and a Wi-Fi 6 sounding](../../assets/img/wifi/bf-messages.svg)

| Device | Address | Antennas |
|---|---|---|
| Access point | `02:00:00:00:0a:01` | 4 |
| Client 5 (AID 5) | `02:00:00:00:0c:05` | 2 |
| Client 6 (AID 6) | `02:00:00:00:0c:06` | 2 |

---

The viewer shows eight frames in the layout of a protocol analyser. Choose a frame, then a field: its bytes are marked, and the line below gives the Wireshark field name. You can also click on a byte.

<figure class="explainer" data-explainer="packets" data-frames="beamforming"></figure>

You can open the same frames in Wireshark: [beamforming-example.pcap](/captures/beamforming-example.pcap).

These are **constructed examples, not a recording**. The angles in the reports are not random bytes, though. I computed them from a simulated room, with six reflections between four AP antennas and two client antennas, using the same decomposition and quantisation as a client. Wireshark decodes the angles back to exactly the numbers I packed. Elements that have nothing to do with beamforming are left out, the encrypted data is dummy data, and the SNR values are chosen for the example.

---

#### Frames 1 and 2: Who Can Beamform?

---

The roles are in the VHT Capabilities element, and again in the HE Capabilities element:

| Field | AP (frame 1) | Client (frame 2) |
|---|---|---|
| VHT Capabilities Info | `10 08 0b 00` | `10 70 10 00` |
| SU Beamformer, bit 11 | **1** | 0 |
| SU Beamformee, bit 12 | 0 | **1** |
| Beamformee STS, bits 13-15 | 0 | **3**: can measure 4 antennas |
| Sounding Dimensions, bits 16-18 | **3**: sounds with 4 antennas | 0 |
| MU Beamformer / Beamformee, bits 19 and 20 | MU beamformer | MU beamformee |
| HE PHY Capabilities, octets 4 and 5 | `80 02`: SU and MU beamformer | `00 0d`: SU beamformee, STS 3 |

---

The AP can sound `min(3, 3) + 1 = 4` antennas, so every report in this example has Nr = 4 rows. If the client announced STS 1, the same AP would sound only two of its four antennas.

---

#### Frame 3: VHT NDP Announcement

---

| Bytes | Field | Meaning |
|---|---|---|
| `54 00` | Frame Control | Control frame, subtype 5: NDP Announcement |
| `bc 02` | Duration | 700 µs: protects the NDP and the report |
| `02 00 00 00 0c 05` | Receiver | Client 5. With one client, the NDPA is not broadcast |
| `02 00 00 00 0a 01` | Transmitter | The AP |
| `14` | Sounding Dialog Token | Bits 0-1 = 0: **VHT**. Bits 2-7 = **5** |
| `05 00` | STA Info | AID **5**, feedback type 0 = SU. With SU feedback, Nc is not given |

---

The NDP follows 16 µs later. It has no MAC header, so no capture shows it as a frame. You can only see the gap between the NDPA and the report.

---

#### Frame 4: the VHT Report

---

The answer is an **Action No Ack** frame (Frame Control `e0 00`), so it is not acknowledged and not repeated:

| Bytes | Field | Meaning |
|---|---|---|
| `15 00` | Category, Action | 21 = VHT, 0 = Compressed Beamforming |
| `99 86 14` | MIMO Control | 4 × 2, 80 MHz, Ng = 4, codebook 1, SU, **token 5**, decoded above |
| `29 16` | Average SNR | `29` = 41 → 41 / 4 + 22 = **32.25 dB**. `16` = 22 → **27.5 dB** |

---

Then follow 388 bytes of angles: 62 subcarriers × 10 angles × 5 bits on average, 3,100 bits. The token is 5 again, so the AP knows that this report answers frame 3.

The first 50 bits describe the first subcarrier:

| Angle | Bits | Value | Angle in degrees |
|---|---|---|---|
| φ11, φ21, φ31 | 6 each | 16, 26, 33 | 92.8, 149.1, 188.4 |
| ψ21, ψ31, ψ41 | 4 each | 5, 2, 3 | 30.9, 14.1, 19.7 |
| φ22, φ32 | 6 each | 35, 5 | 199.7, 30.9 |
| ψ32, ψ42 | 4 each | 10, 6 | 59.1, 36.6 |

---

A φ value k means (k + 0.5) × 360° / 64, and a ψ value means (k + 0.5) × 90° / 16. These 10 numbers rebuild the first column of V with an error of 0.4% of the power. That is 0.02 dB less beamforming gain.

**Why MU feedback needs more bits.** I repeated this for all 62 subcarriers with each codebook. The second column shows the loss of the beam. The third shows how much of the signal meant for one stream leaks into the direction of the other, which is what a null in MU-MIMO must suppress:

| Codebook (φ, ψ bits) | Loss of the beam | Leakage into the other direction |
|---|---|---|
| SU, codebook 0 (4, 2) | 0.16 dB | −19 dB |
| SU, codebook 1 (6, 4) | 0.01 dB | −31 dB |
| MU, codebook 0 (7, 5) | 0.003 dB | −37 dB |
| MU, codebook 1 (9, 7) | < 0.001 dB | −49 dB |

---

For the beam, even the coarsest codebook is fine. For a null, −19 dB caps the SINR of the other client at about 19 dB, before any movement. This is the precision argument of the earlier section, in numbers.

Wireshark numbers the subcarriers of a VHT report −122, −121, −120 and so on. With Ng = 4 they are about four apart, so read these numbers as positions in the list.

---

#### Frame 5: the Steered Data

---

Nothing in the MAC header shows the steering. Only the radio header of the capture card shows it, from the signal field of the physical header:

| Bytes | Field | Meaning |
|---|---|---|
| `24` | VHT flags | Bit 5: **beamformed**. Bit 2: short guard interval |
| `04` | Bandwidth | 80 MHz |
| `92` | User 0 | MCS **9**, **2** streams |

---

This flag is set by the transmitter. A sniffer next to the AP may decode this frame worse than client 5 does, because the frame was steered to client 5, not to the sniffer.

---

#### Frames 6 to 8: Wi-Fi 6 Sounding of Two Clients

---

![Layout of the NDP Announcement, the HE STA Info field and the HE MIMO Control field](../../assets/img/wifi/bf-ndpa.svg)

Frame 6 is again an NDP Announcement, but the token `1a` has variant 2, **HE**, and number 6. Each client now gets 4 bytes:

| Bits of `05 00 90 32` | Field | Value |
|---|---|---|
| 0-10 | AID11 | 5 |
| 11-17, 18-24 | RU Start and End Index | 0 and 36: the **whole 80 MHz** |
| 25-26 | Feedback Type and Ng | 1: SU, Ng = **16** |
| 28 | Codebook | 1: φ 6 bits, ψ 4 bits |
| 29-31 | Nc | 1: two columns |

---

The receiver is broadcast, and client 6 gets the same 4 bytes with AID 6. The RU indices would also allow a client to report only part of the channel.

Frame 7 is a **Trigger frame of type 1**, Beamforming Report Poll. It replaces the polls of Wi-Fi 5:

| Field | Value |
|---|---|
| Common Info `e1 05 2a b0 e2 ff df 7f` | Type 1, UL Length 94 = **152 µs**, 80 MHz |
| User Info, client 5 | RU 61: the first 20 MHz, 242 tones, MCS 3 |
| User Info, client 6 | RU 62: the second 20 MHz |
| Feedback Segment Retransmission Bitmap | `ff`: send all segments |

---

Both clients answer at the same time, in their own 20 MHz. Frame 8 is the report of client 5:

| Bytes | Field | Meaning |
|---|---|---|
| `1e 00` | Category, Action | 30 = HE, 0 = Compressed Beamforming and CQI |
| `99 83 00 92 01` | HE MIMO Control | 4 × 2, 80 MHz, Ng = 16, codebook 1, SU, RU 0 to 36, **token 6** |
| `1d 0a` | Average SNR | 29.25 dB and 24.5 dB |

---

The angles follow: 64 tones × 50 bits = 400 bytes. HE uses four times more subcarriers than VHT, but with Ng = 16 the report is about as long as the VHT report with Ng = 4.

**A Wireshark bug.** The tones of this report are −500, −484 … −4, then 4, 20 … 500. Wireshark's own table of RU boundaries says the same. But it counts in steps of 16 across the centre of the channel, so after −4 it shows 12, 28 and so on, eight tones too high. It never reaches 500, reads past the end, and marks the frame as malformed. The angles are still decoded correctly, only their labels are wrong after the centre. This is in Wireshark 4.2.2 and in the current source. For 20 MHz, the code handles the centre correctly.

---

#### Reading Order for a Beamforming Problem

---

1. **Capabilities:** does the AP say beamformer, and the client beamformee? Compare Sounding Dimensions with Beamformee STS.
2. **NDPA:** is there one, how often, and for which AIDs?
3. **Report:** does an Action No Ack with the same token follow within a few hundred microseconds? A missing report is the clearest sign of a problem.
4. **MIMO Control:** what are Nr, Nc, the bandwidth, Ng and the codebook? Nr shows how many antennas were really sounded.
5. **SNR:** a low average SNR in the report means a weak link, whatever the steering does.
6. **Data:** compare MCS and retries in the frames after a sounding with those before it.

---

### Seeing It in a Capture

---

Reports are management frames that are normally sent without encryption, so monitor mode can read them. Useful Wireshark filters: [1]

| What | Filter |
|---|---|
| NDP Announcements | `wlan.fc.type_subtype == 0x15` |
| Beamforming Report Polls | `wlan.fc.type_subtype == 0x14` |
| HE NDP Announcements | `wlan.ndp.token.variant == 2` |
| HE Beamforming Report Poll Triggers | `wlan.trigger.he.trigger_type == 1` |
| VHT compressed reports | `wlan.fixed.category_code == 21 && wlan.vht.action == 0` |
| HE compressed reports | `wlan.he.mimo.nr_index` |
| Report for one sounding | `wlan.vht.mimo_control.sounding_dialog_token_nbr == 5` |
| Reports for MU only (VHT) | `wlan.vht.mimo_control.feedbacktype == 1` |
| APs that can beamform (VHT) | `wlan.vht.capabilities.subeamformer == 1` |
| Data sent beamformed (VHT) | `wlan_radio.11ac.beamformed == 1` |

---

You will not see the NDP itself as a normal frame, since it has no MAC header. It is the gap between the NDPA and the report.

Two warnings. First, a sniffer in another position receives beamformed data *worse* than the client does, so missing data frames in the capture do not mean missing data on the air. Place the sniffer next to the client. Second, do not trust the "beamformed" flag completely. In the study mentioned above, one Wi-Fi 7 AP had 601 of 605 frames that looked steered, and the receiver reported the flag on none of them. [3]

---

#### A Privacy Note

---

VHT Action frames do not count as robust management frames, so PMF does not protect VHT reports. [2] Anyone nearby can record them, and they describe how the room affects the signal, many times per second. Researchers use exactly this data to detect movement and activity, without connecting to the network and without special hardware. It is a useful sensing tool, and something to know about before calling a Wi-Fi network private.

---

### Troubleshooting

---

| Symptom | Likely cause |
|---|---|
| No NDPA frames in the capture | Beamformer is not enabled on the AP, or the client is not a beamformee |
| NDPA is sent, but no report follows | The client did not decode the NDP, or has a beamformee bug. Try fewer sounding dimensions or `use_sta_nsts=1` |
| Reports arrive, but throughput does not change | As many streams as AP antennas, the client is already at the top MCS, or the AP is at the power limit |
| 2x2 link is slower with beamforming on | The weaker stream got worse. Disable beamforming and compare |
| High retries with MU-MIMO, fine without | Clients are moving or feedback is old. Disable the MU beamformer |
| Good in the lab, ordinary in the office | Movement. Compare with clients that people actually hold |
| High airtime with little data | Sounding too often for too many clients, at wide bandwidth |

---

When testing, change one thing at a time, use a **fixed position at medium range**, and run each case several times while moving the client a few centimetres between runs. Next to the AP there is no room for improvement, and a single position measures one fading hole, not beamforming.

---

### Practical Advice

---

1. **Leave single-user beamforming on** with 3 or more AP antennas. It costs little and helps the worst spots most.
2. **Treat MU-MIMO as optional.** Test with it off. For many small flows, OFDMA is the better tool.
3. **Count spare antennas, not antennas.** A 4x4 AP is worth buying for two-stream phones, even though no phone has four antennas.
4. **Do not plan coverage around it.** Design the cell for non-beamformed beacons at your chosen basic rate, and treat the gain as a bonus.
5. **In 6 GHz, remember the radiated power limit.** At low-power indoor limits the array gain does not raise the peak.

---

### Summary

---

1. Beamforming makes signal copies add in phase at one point. Indoors this is a focus point made of reflections, not a beam in a direction.
2. The AP learns the channel with an NDPA, an NDP and a compressed report. The report carries the matrix V as quantised angles, not the raw channel.
3. One stream gains about $10 \log_{10} N$ dB on average, and more in fading holes. Gain needs more AP antennas than streams, and a 2x2 link with two streams can lose.
4. Single-user beams tolerate movement of several millimetres. MU-MIMO nulls need to be accurate to about one millimetre.
5. Regulators count array gain as antenna gain, and 6 GHz indoor limits leave no room for it at full power.
6. Beacons are not beamformed, so it improves rates inside the cell rather than the size of the cell.
7. Check driver counters and captures rather than the feature list: capability bits only say what is possible.

---

### References

---

[1] Wireshark source, `epan/dissectors/packet-ieee80211.c` (VHT/HE compressed beamforming report, subcarrier tables, display filters). https://github.com/wireshark/wireshark \
[2] Linux kernel source (mainline, December 2026): `drivers/net/wireless/mediatek/mt76/mt7915/` (`mcu.c`, `init.c`, `debugfs.c`), `include/linux/ieee80211.h`. https://github.com/torvalds/linux \
[3] R. C. Kamath, C. Aldana and K. Guruswamy, "Detecting Transmit Precoding in Commodity Wi-Fi Channel State Information and Its Effect on Measured Channel Statistics," arXiv:2611.33881, 2026. https://arxiv.org/abs/2611.33881 \
[4] FCC, 47 CFR §15.247(b)(4), (c)(2) and §15.407(a). https://www.ecfr.gov/current/title-47/chapter-I/subchapter-A/part-15 \
[5] hostapd source (snapshot 2026-12-16), `hostapd/hostapd.conf`. https://w1.fi/cgit/hostap/ \
[6] OpenWrt, `wifi-scripts` package. https://github.com/openwrt/openwrt/tree/main/package/network/config/wifi-scripts \
[7] H. Yu and T. Kim, "Beamforming Transmission in IEEE 802.11ac under Time-Varying Channels," *The Scientific World Journal*, 2014. https://www.ncbi.nlm.nih.gov/pmc/articles/PMC4135171/
