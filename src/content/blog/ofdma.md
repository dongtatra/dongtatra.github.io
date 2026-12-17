---
title: 'OFDMA in Wi-Fi: How It Works and When It Helps'
description: 'OFDMA in Wi-Fi 6 and Wi-Fi 7 explained: resource units, downlink and uplink, Trigger frames, buffer reports, MU EDCA, random access, the 802.11 frames decoded byte by byte, when it is faster and when it is slower, measurements on real access points, Linux driver counters, capture filters and troubleshooting.'
pubDate: 'December 17 2026'
heroImage: '../../assets/hero/ofdma.jpg'
category: 'Wi-Fi'
---

OFDMA is the main invention of Wi-Fi 6. It lets an access point talk to many clients in the same transmission, by giving each one a slice of the channel.

It does **not** make a speed test faster. A single laptop downloading a file gains nothing, and may lose a little. OFDMA solves a different problem: many devices, each with a small amount of data, spending more time on *preparing* to talk than on talking.

This post explains how the channel is divided, how the AP controls uplink, and when OFDMA wins or loses, with a calculation and with published measurements. It belongs together with [MIMO](/blog/mimo/), [Target Wake Time](/blog/twt/) and [BSS Color](/blog/bss-color/).

---

### The Problem: Overhead

---

To send one small packet, an AP must wait for a free channel, count down a random backoff, send a preamble, send the data, and wait for the acknowledgement. Here is the time for 200 bytes on an 80 MHz channel at MCS 7 with one stream:

| Step | Time |
|---|---|
| Waiting and average backoff | 110 µs |
| Preamble | 43 µs |
| **Data** | **14 µs** |
| Gap and acknowledgement | 48 µs |

---

The data takes about **6%** of the time. A faster data rate cannot help, because only the 14 µs would shrink.

Wi-Fi already had one answer: **aggregation**. Collect many packets and send them behind one preamble. This works very well when one client has a lot of data. It does nothing for 20 clients with one packet each, such as voice calls, games, sensors, or the acknowledgements of TCP downloads.

OFDMA is aggregation **across clients**: one wait, one preamble, and data for everybody.

---

### Dividing the Channel: Resource Units

---

OFDM, used since 802.11a, sends data on many narrow subcarriers, called **tones**. Until Wi-Fi 5, all tones in a frame belonged to one client, except with MU-MIMO.

Wi-Fi 6 made the tones four times narrower, 78.125 kHz instead of 312.5 kHz, so there are four times as many. It then allowed groups of tones to be given to different clients. A group is a **resource unit (RU)**.

![How an 80 MHz channel is divided into resource units](../../assets/img/wifi/of-rus.svg)

| RU size | About | In 20 MHz | In 40 MHz | In 80 MHz | Rate, MCS 7, 1 stream |
|---|---|---|---|---|---|
| 26 tones | 2 MHz | 9 | 18 | 37 | 8.8 Mbit/s |
| 52 tones | 4 MHz | 4 | 8 | 16 | 17.6 Mbit/s |
| 106 tones | 8 MHz | 2 | 4 | 8 | 37.5 Mbit/s |
| 242 tones | 20 MHz | 1 | 2 | 4 | 86 Mbit/s |
| 484 tones | 40 MHz | – | 1 | 2 | 172 Mbit/s |
| 996 tones | 80 MHz | – | – | 1 | 360 Mbit/s |

---

Some details matter in practice:

- **Dividing costs capacity.** Eight 106-tone units carry 816 data tones, while one 996-tone unit carries 980. That is a loss of 17%. Data that is big enough to fill the channel alone should not be divided.
- **Sizes can be mixed.** A video client can get 242 tones, while four sensors get 26 each.
- **One RU per client in Wi-Fi 6.** Wi-Fi 7 allows several RUs for one client, which makes it easier to fill the channel. See [Wi-Fi 7](/blog/wifi7/).

---

### Downlink: the Easy Half

---

The AP has all the data in its own queues, so it decides alone:

1. It wins the channel as usual.
2. It sends one **HE MU PPDU**. The preamble is sent on the whole channel. A field called **HE-SIG-B** is the map: which client has which RU, with which MCS.
3. Each client reads the map, decodes its own RU and ignores the rest.
4. The clients acknowledge **at the same time**, also with OFDMA.

Two limits come from the fact that it is one transmission:

- **Everybody finishes together.** If one client has 1500 bytes and another has 100, the second RU is mostly padding. A good scheduler groups clients with similar airtime.
- **Power is shared.** The AP divides its transmit power over the channel, so a small downlink RU does not reach further than a normal frame with the same MCS.

---

### Uplink: the Hard Half

---

In uplink, the transmitters are different devices. They do not know about each other, and their signals must arrive at the AP together. Wi-Fi had never done this before. So the AP takes control, with **Trigger frames**:

![Uplink OFDMA: buffer status poll, reports, trigger, parallel data and one acknowledgement](../../assets/img/wifi/of-uplink.svg)

1. **Who has data?** The AP does not know the clients' queues. It can ask with a **Buffer Status Report Poll (BSRP)**. Clients also add a report to normal frames.
2. **Who sends where?** A **Basic Trigger** gives each client an RU, an MCS, a common length, and a target signal strength.
3. **All answer together**, exactly one SIFS (16 µs) later. Those with less data add padding.
4. **The AP acknowledges everybody** with one Multi-STA Block Ack.

---

#### What Is Inside a Trigger Frame

---

Each client gets 5 bytes of *User Info*, followed by a part that depends on the trigger type. [5] A calculated example:

| Field in `05 a0 f6 00 32` | Value | Meaning |
|---|---|---|
| AID12 | 5 | Client number 5 |
| RU Allocation | 53 | The first 106-tone unit |
| FEC | 1 | LDPC |
| MCS | 7 | |
| Spatial Streams | 1 | Starting at stream 1 |
| UL Target RSSI | 50 | −110 + 50 = **−60 dBm** at the AP |

The last field is important. Each client must **choose its power** so that its signal arrives at the level the AP asked for. Otherwise the client next to the AP would drown the distant one in the neighbouring RU. Clients must also correct their clock against the Trigger frame, because a frequency error would move their tones into somebody else's RU.

---

#### A Useful Side Effect: Range

---

A client has limited power, often much less than the AP. If it puts all of it into 26 tones instead of 242, each tone gets 10 log(242/26) = **9.7 dB** more. So a small uplink RU can help a distant phone to be heard.

This works only where the limit is *total* power. In 6 GHz, low-power indoor devices are limited in power **per MHz**, and there the advantage mostly disappears.

---

#### Types of Trigger Frames

---

| Type | Name | Purpose |
|---|---|---|
| 0 | Basic | Send your data |
| 1 | Beamforming Report Poll | Send your sounding report |
| 2 | MU-BAR | Send your Block Ack |
| 3 | MU-RTS | Answer with CTS, all together |
| 4 | BSRP | Tell me how much data you have |
| 6 | Bandwidth Query Report Poll | Tell me which channels are free for you |
| 7 | NDP Feedback Report Poll | Very short yes/no answer from many clients |

---

#### Random Access

---

What about a client that is silent, and whom the AP does not ask? The AP can leave some RUs open to everybody, called **UORA** (uplink OFDMA random access). Clients pick one by a random countdown. In the Trigger frame, such an RU is marked with AID 0. Support in products is optional.

---

### MU EDCA: Stop Competing

---

There is a conflict. If the AP schedules the clients, but they *also* compete for the channel as before, they fight against their own AP, which then cannot win the channel to send the Trigger frame.

The solution is a second set of channel access parameters, **MU EDCA**. After a client has sent data in answer to a Trigger frame, it uses these less aggressive values until a timer ends. Each new triggered transmission starts the timer again.

This is OpenWrt's setting for normal traffic (best effort): [4]

| Parameter | Value | Meaning |
|---|---|---|
| `aifsn` | 8 | Wait longer before counting |
| `ecwmin` | 9 | Random backoff up to 511 slots |
| `timer` | 255 | 255 × 8.192 ms ≈ **2.1 seconds** |

---

Here is a trap. If the AP triggers a client once and then forgets it, that client is handicapped for two seconds. It looks like a random lag in the uplink. With an AIFSN of 0, the client may not compete at all until the timer ends.

A client can also refuse. With an **Operating Mode** field, it can tell the AP "do not trigger me", and some do this to save power or when Bluetooth needs the antenna.

---

### The Messages, Byte by Byte

---

This section follows one OFDMA round: an AP sends data to four clients, then collects data from them. The channel is 40 MHz wide and divided into four units of 106 tones.

![Messages of one OFDMA round with four clients](../../assets/img/wifi/of-messages.svg)

| Client (AID) | RU | Uplink MCS | Target level at the AP |
|---|---|---|---|
| 5 | 53 | 7 | −60 dBm |
| 6 | 54 | 7 | −60 dBm |
| 7 | 55 | 4 | −65 dBm |
| 8 | 56 | 2 | −70 dBm |

The viewer shows nine frames in the layout of a protocol analyser. Choose a frame, then a field: its bytes are marked, and the line below gives the Wireshark field name. You can also click on a byte.

<figure class="explainer" data-explainer="packets" data-frames="ofdma"></figure>

You can open the same frames in Wireshark: [ofdma-example.pcap](/captures/ofdma-example.pcap).

These are **constructed examples, not a recording**. I built them from the field layouts in Wireshark, hostapd and the Linux kernel, and Wireshark decodes all nine without an error. The encrypted data is dummy data, and elements that have nothing to do with OFDMA are left out. As with a real capture card, you see only *one* client in frames 2, 5 and 7, although four are active.

---

#### The Trigger Frame

---

![Layout of the Trigger frame and the buffer status report](../../assets/img/wifi/of-trigger.svg)

A Trigger frame is a control frame. It is sent in the old 802.11a format, so every device can decode it and knows how long the channel will be busy.

---

#### Frame 1: the Beacon Sets the MU EDCA Rules

---

| Bytes | Field | Meaning |
|---|---|---|
| `ff 0e 26` | Element header | MU EDCA Parameter Set (38), 14 bytes |
| `00` | QoS Info | Version 0 of the values |
| `08 a9 ff` | **Best effort** | AIFSN 8, backoff from 511 to 1023 slots, timer 255 |
| `2f a9 ff` | Background | AIFSN 15, the same backoff, timer 255 |
| `45 75 ff` | Video | AIFSN 5, backoff from 31 to 127 slots, timer 255 |
| `65 75 ff` | Voice | The same as video, timer 255 |

These are OpenWrt's default values. [4] The second byte holds two exponents: in `a9`, the 9 is the minimum (2⁹ − 1 = 511) and the `a` is the maximum (2¹⁰ − 1 = 1023).

---

#### Frame 2: Downlink Data, and the Map

---

The map of the channel is in HE-SIG-B, in the physical header. The capture card copies it into the **radiotap header**, in front of the frame:

| Bytes | Field | Meaning |
|---|---|---|
| `36 44` | HE Data 1 | Format 2 = **HE MU**, so it is a multi-user frame |
| `50 00` | HE Data 4 | The card followed the client with STA-ID **5** |
| `06 00` | HE Data 5 | This client had a **106-tone** unit |
| `60 00 00 00` | RUs, channel 1 | 96: two 106-tone units, one client in each |
| `60 00 00 00` | RUs, channel 2 | 96: the same in the second 20 MHz |

The number 96 is a code for "106 + 106 tones". [7] Two units in each of two 20 MHz parts make four clients. This is how you can see *how many* clients were served, although the card decoded only one.

---

#### Frame 3: MU-BAR, "Send Your Block Acks"

---

Four clients cannot acknowledge one after the other without losing the time that OFDMA saved. So the AP sends a Trigger frame of type 2. Each client gets its User Info and four more bytes:

| Bytes | Field | Meaning |
|---|---|---|
| `05 a0 76 00 32` | User Info | Client 5, RU 53, MCS 3, target −60 dBm |
| `04 00` | BAR Control | Compressed Block Ack |
| `40 06` | Starting Sequence | Answer for frames from number **100** |

Some APs use another way: they put the trigger information into the data frames, and then no MU-BAR appears in the capture.

---

#### Frames 4 and 5: Question and Answer

---

Frame 4 is a **BSRP** Trigger. Client 5 answers in its RU with an empty data frame (QoS Null). The answer is in the 4 bytes of the HE Control field, `4f 40 0c 0c`:

| Bits | Field | Value |
|---|---|---|
| 0-1 | Variant | 3 = HE |
| 2-5 | Control ID | 3 = Buffer Status Report |
| 6-9 | ACI Bitmap | 1 = only best effort has data |
| 14-15 | Scaling Factor | 1 = units of 256 bytes |
| 16-23 | Queue Size High | 12 × 256 = **3072 bytes** in the most important queue |
| 24-31 | Queue Size All | 12 × 256 = **3072 bytes** in all queues |

The units can be 16, 256, 2048 or 32768 bytes. With the largest unit, the report is very rough: the AP cannot see the difference between 1 and 32 kB.

---

#### Frame 6: the Basic Trigger

---

The common part is the same for everybody:

| Bits of `30 2e 26 b0 e2 ff df 7f` | Field | Value |
|---|---|---|
| 0-3 | Trigger Type | 0 = Basic |
| 4-15 | UL Length | **739** |
| 17 | CS Required | 1: clients must check that the channel is free |
| 18-19 | UL BW | 1 = 40 MHz |
| 20-21 | GI and LTF Type | 2 = long guard interval, 3.2 µs |
| 28-33 | AP Tx Power | 43 − 20 = **23 dBm** |
| 37-52 | UL Spatial Reuse | All ones: neighbours must not [reuse](/blog/bss-color/) this time |

**How long is 739?** The number is not a size in bytes. It describes a time:

$$
T = 20 + \frac{739 + 5}{3} \times 4 = 1012 \ \mu s
$$

All four clients must fill exactly this time. What fits into it depends on the MCS:

| Client | MCS in 106 tones | Fits into 1012 µs |
|---|---|---|
| 5 and 6 | 7 | About 3.7 kB |
| 7 | 4 | About 2.2 kB |
| 8 | 2 | About 1.1 kB |

Client 5 reported 3072 bytes, so its data fits. A client with less data adds padding.

**How does a client choose its power?** The AP says that it transmits with 23 dBm. If client 5 receives the Trigger at −45 dBm, the signal loses 68 dB on the way. To arrive at −60 dBm, the client must send with −60 + 68 = **8 dBm**.

If that result is more than the client can transmit, it arrives too weak. This is the normal reason for a slow client at the cell edge.

The frame ends with **padding**, which begins with the impossible client number 4095 (`ff ff`). It carries no information. It only gives the clients time to prepare, because they must answer after 16 µs.

---

#### Frame 7: the Triggered Data

---

| Bytes | Field | Meaning |
|---|---|---|
| `37 7c` | HE Data 1 | Format 3 = **HE TB**, trigger-based |
| `aa 07` | HE Data 3 | Color 42, **uplink**, MCS 7 |
| `26 00` | HE Data 5 | 106-tone unit, guard interval 3.2 µs |

Compare these values with the User Info in frame 6. The client had no choice: unit, MCS and guard interval are the ones that the AP ordered.

A frame with format 3 is the **proof of uplink OFDMA or uplink MU-MIMO**. A client never sends it without a Trigger.

---

#### Frame 8: One Answer for All

---

| Bytes | Field | Meaning |
|---|---|---|
| `16 00` | Block Ack Control | Type 11 = **Multi-STA** |
| `05 00 40 1f 03 00 00 00 00 00 00 00` | Client 5 | From number 500: `03` = 500 and 501 received |
| `06 00 40 33 03 00 00 00 00 00 00 00` | Client 6 | From number 820: `03` = 820 and 821 received |
| `07 00 d0 04 01 00 00 00 00 00 00 00` | Client 7 | From number 77: `01` = 77 received, **78 is missing** |

Each client has 2 bytes for its number and traffic type, 2 bytes for the first sequence number, and a bitmap. Read the bitmap as in [Block Ack](/blog/blockack/).

**Client 8 is not in the list.** In this example, the AP received nothing from it. If this happens again and again to the same client, compare its target level and MCS in the Trigger frames.

---

#### Frame 9: a Client Says No

---

The HE Control field can also carry the **Operating Mode**. In `47 1a 00 00`, the Control ID is 1, and *UL MU Disable* is 1. From now on, the AP must not trigger client 5. The client sends its data in the normal way, one at a time.

This small frame is easy to miss, and it explains many cases of "uplink OFDMA does not work with this phone".

---

#### Reading Order for an OFDMA Problem

---

1. **Trigger frames:** are there any of type 0? If not, the AP does not use uplink OFDMA at all.
2. **User Info:** how many clients are in each Trigger? With only one, there is no gain.
3. **Answer:** is there an HE TB frame 16 µs after the Trigger? If it is missing, the client did not hear the Trigger, or the channel was busy at its place.
4. **Multi-STA Block Ack:** which clients are missing, and which bitmaps have gaps?
5. **Operating Mode:** did the client disable uplink MU?
6. **After the last Trigger:** does the client wait for a long time? Compare the pause with the MU EDCA timer.

---

### When Is It Faster?

---

I calculated the time to send data to several clients, one after the other and with OFDMA. Change the number of clients and the size:

![Calculated gain of downlink OFDMA over one client at a time](../../assets/img/wifi/of-gain.svg)

<figure class="explainer" data-explainer="ofdma"></figure>

| Data per client | 2 clients | 4 clients | 8 clients |
|---|---|---|---|
| 200 bytes | 1.2× | 2.3× | 4.1× |
| 1.3 kB | 1.2× | 2.0× | 3.0× |
| 4 kB | 1.1× | 1.6× | 1.9× |
| 16 kB | 1.0× | 1.2× | 1.2× |

---

OFDMA needs **two** things: several clients waiting *at the same moment*, and *little* data for each. With one of them missing, the gain is gone.

The model is simple: perfect reception, equal RUs, every client with the same amount of data, and no other networks. It includes a 150 µs pause before each OFDMA frame, which comes from the measurements below.

---

### What Was Measured on Real Hardware

---

#### A Good Case

---

Liu and Choi tested two commercial APs, with Broadcom and Qualcomm chips, and up to eight clients. [1]

| Test | Result |
|---|---|
| Downlink, 8 clients, 1.3 kB each | 54 → 128 Mbit/s |
| Best case, downlink / uplink | 2.6× / 3.2× |
| Downlink, 8 clients, 16 kB | At most 35% more |
| 4 clients | Always less than 50% more |
| **2 clients** | **Slower than without OFDMA** |
| Latency with a busy Wi-Fi 5 neighbour | Up to 5× lower |
| Latency, downlink, without neighbours | No real difference |

---

They found the reason for the bad result with two clients: both APs paused for about **150 µs** before OFDMA frames, against 34 µs normally. My model includes that pause and still shows a small gain for two clients, so treat the model as optimistic.

The latency result is the most interesting one. When a neighbour keeps the channel busy, every chance to transmit is precious. With OFDMA one chance serves eight clients.

There was also a cost. Clients used **more energy**, up to 2.4 times for short transmissions and 6 times for heavy traffic. The radio stays on for longer at the low rate of a small RU, and the chips do not save much power at narrow bandwidth. For battery devices, [TWT](/blog/twt/) is the better tool.

---

#### A Bad Case

---

A student project in 2019 tested two early reference boards with three clients. [2] On one, throughput fell from **77 to 11 Mbit/s** with OFDMA on. It used a fixed map for five clients, so part of the channel was always empty. The other board chose OFDMA for less than 2% of frames in normal home traffic.

This is old hardware, but the lesson remains: **the standard defines the frames, not the scheduler.** The quality of OFDMA is the quality of the firmware.

---

### OFDMA or MU-MIMO?

---

Both serve several clients at once, in different ways:

| | OFDMA | MU-MIMO |
|---|---|---|
| Divides | Frequency | Space |
| Total rate | Same or slightly lower | Higher, in theory |
| Saves | Overhead | Airtime of large data |
| Good for | Many clients, small packets | Few clients, large data, good signal |
| Needs [sounding](/blog/beamforming/) | No | Yes, often |
| Moving clients | Fine | Difficult |

---

### Linux: Where Is the Switch?

---

hostapd has no option called "OFDMA". It only sets the MU EDCA values (`he_mu_edca_ac_be_aifsn` and so on). The kernel's mac80211 has no OFDMA scheduler either. **The decision is in the firmware**, and the driver only allows it: [3]

- **ath11k** (Qualcomm) enables downlink and uplink OFDMA for each interface, with no setting for the user.
- **mt7915** (MediaTek) enables downlink OFDMA for each client. On radar (DFS) channels it also checks the neighbours: if one AP does not announce that it tolerates narrow 26-tone uplink signals, the driver disables them, because an old AP could mistake such a signal for radar.

---

#### Is It Being Used?

---

This is the question to ask first. Look at the counters, not at the settings page:

```bash
# MediaTek mt7915: statistics must be enabled first
cd /sys/kernel/debug/ieee80211/phy0/mt76
echo 1 > muru_debug
cat muru_stats          # "Downlink OFDMA" and "Trigger-based Uplink OFDMA"
                        # counted for 2, 3, 4, 5-8, 9-16 and more RUs

# Qualcomm ath11k: transmit statistics for multi-user frames
cd /sys/kernel/debug/ieee80211/phy0/ath11k
echo 17 > htt_stats_type
cat htt_stats           # ax_ofdma_sch_nusers_..., ax_ul_ofdma_basic_sch_nusers_...

# Any driver that reports it
iw dev wlan0 station dump | grep RU-ALLOC
```

In `iw`, `HE-RU-ALLOC` is a number: 0 is 26 tones, 1 is 52, 2 is 106, 3 is 242, 4 is 484, 5 is 996. I read these names in the source code and did not run them on hardware. Paths can differ between versions.

---

### Seeing It in a Capture

---

| What | Wireshark filter |
|---|---|
| All Trigger frames | `wlan.fc.type_subtype == 0x0012` |
| Only Basic Triggers | `wlan.trigger.he.trigger_type == 0` |
| Triggers for client 5 | `wlan.trigger.he.user_info.aid12 == 5` |
| RU and target level | `wlan.trigger.he.ru_allocation`, `wlan.trigger.he.ul_target_rssi` |
| Queue sizes reported by clients | `wlan.htc.he.a_control.bsr.queue_size_all` |
| MU EDCA timer | `wlan.ext_tag.mu_edca_parameter_set.mu_edca_timer` |
| RU of a received frame | `radiotap.he.data_5.data_bw_ru_allocation` |
| Triggered uplink frames | `radiotap.he.data_1.ppdu_format == 3` |
| Multi-STA Block Acks | `wlan.ba.control.ba_type == 11` |
| Clients that refuse Triggers | `wlan.htc.he.a_control.om.ul_mu_disable == 1` |

---

The names are from the current Wireshark source. Some are shorter in older versions: in 4.2.2, the target level is `wlan.trigger.he.target_rssi`.

**A normal sniffer cannot see everything.** A Wi-Fi card decodes one RU at a time, like a client, so in downlink OFDMA it shows the data of one client at most. Some cards let you choose the AID to follow. Trigger frames and Block Acks use the old, simple format, and they are easy to capture. If you see Basic Triggers and Multi-STA Block Acks, uplink OFDMA is working.

---

### Troubleshooting

---

| Symptom | Likely cause |
|---|---|
| OFDMA is on, counters stay at zero | Normal with one or two clients, or with large downloads: the scheduler prefers aggregation |
| Speed test is slower with OFDMA | Expected with few clients. Test with many clients and small packets |
| Uplink lag of up to two seconds | Check the MU EDCA timer, and whether Triggers stop |
| One client has very slow uplink | It gets a small RU, or it cannot reach the target RSSI |
| Client ignores Triggers | It disabled uplink MU in its Operating Mode, or its driver has a fault |
| Old device disconnects or cannot see the network | Some early drivers do not handle Wi-Fi 6 Beacons. Update it |
| Phones lose battery faster | Small RUs keep the radio on longer. Consider TWT |

To test fairly, use at least eight Wi-Fi 6 clients, send small UDP packets to all of them **at the same time**, and compare latency as well as throughput. One `iperf3` TCP stream will show nothing.

---

### Practical Advice

---

1. **Leave it on** with current firmware, and judge it by counters and latency. Turn it off only to solve a proven problem.
2. **Expect results in crowded places**: offices with calls, schools, stations, factories with sensors. In a home with three active devices, expect little.
3. **Old clients reduce the benefit.** Wi-Fi 4 and 5 devices cannot take part, and they still need their own airtime.
4. **Update the AP's firmware.** The scheduler is there, and it has improved more than any setting can.
5. **Wide channels and OFDMA fit together.** In 80 MHz, one small packet wastes a lot. Divided between eight clients, the width is used.
6. **Do not change MU EDCA values** without a capture that proves the need.

---

### Summary

---

1. OFDMA divides a channel into resource units, so one transmission serves many clients.
2. It removes overhead. It does not raise the peak rate.
3. Downlink is simple: the AP has the data. Uplink needs Trigger frames, buffer reports, power control and exact timing.
4. MU EDCA makes scheduled clients compete less, with a timer that can cause lag.
5. It helps with many clients *and* small packets. With two clients it was slower on real hardware.
6. The firmware's scheduler decides everything. Check the counters to see whether it is used at all.

---

### References

---

[1] R. Liu and N. Choi, "A First Look at Wi-Fi 6 in Action: Throughput, Latency, Energy Efficiency, and Security," Proc. ACM Meas. Anal. Comput. Syst., vol. 7, no. 1, 2023. https://dl.acm.org/doi/10.1145/3579451 \
[2] D. Weller, R. Dijksman Mensenkamp, A. van der Vegt, J.-W. van Bloem and C. de Laat, "Wi-Fi 6 performance measurements of 1024-QAM and DL OFDMA," student report, University of Amsterdam, 2019. https://rp.os3.nl/2018-2019/p22/report.pdf \
[3] Linux kernel source (mainline, December 2026): `drivers/net/wireless/ath/ath11k/`, `drivers/net/wireless/mediatek/mt76/mt7915/`, `net/wireless/util.c`. https://github.com/torvalds/linux \
[4] OpenWrt source (December 2026), `mac80211.sh` in the `wifi-scripts` package. https://github.com/openwrt/openwrt/tree/main/package/network/config/wifi-scripts \
[5] Wireshark source, `packet-ieee80211.c` and `packet-ieee80211-radiotap.c`: Trigger frame types and fields. https://github.com/wireshark/wireshark \
[6] IEEE Std 802.11-2024, clauses 26 and 27 (high efficiency MAC and PHY). I did not have the text. \
[7] Keysight, "802.11ax RU Allocation Subfield." https://helpfiles.keysight.com/csg/n7617/Content/Main/802.11ax%20RU%20Allocation%20Subfield.htm
