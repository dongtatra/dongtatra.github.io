---
title: 'Target Wake Time (TWT) in Wi-Fi 6 and Wi-Fi 7'
description: 'How Target Wake Time works on the air: the TWT element bit by bit, individual, broadcast and restricted TWT, what it saves in real microamps, how Linux implements it, and why long sleep intervals break in practice.'
pubDate: 'December 16 2026'
heroImage: '../../assets/hero/twt.jpg'
category: 'Wi-Fi'
---

Target Wake Time lets a station and an AP agree on exactly when the station will be awake. Between those moments the station can switch its radio off, and the AP knows not to bother it. The idea is simple enough to fit in one sentence, but most TWT problems come from the details around it: which side decides the schedule, what happens when the AP says neither yes nor no, and what the rest of the network does while the station sleeps for ten minutes. This post covers the protocol down to the bits, the power numbers, the Linux code, and the traps. For background see [Wi-Fi Overview](/blog/wifi-overview/), [Wi-Fi 7](/blog/wifi7/) and [QoS](/blog/qos/).

---

### The Problem with Waking for Beacons

---

Classic 802.11 power save is built around the Beacon. The AP buffers frames for a dozing station and sets that station's bit in the TIM. The station wakes, reads the Beacon, and fetches its data if the bit is set. Broadcast and multicast frames go out after each DTIM Beacon, so a station that wants them has to wake for every DTIM.

This has two weaknesses:

- **The AP's configuration sets the wake rate.** With a 102.4 ms Beacon interval and DTIM 3, the station wakes about 280,000 times a day, even if it has one reading to send per hour.
- **Everyone wakes together.** All dozing stations look at the same Beacon, then compete for the channel at the same moment to collect their data.

TWT fixes both by giving each station, or group of stations, its own appointment. It first appeared in 802.11ah (Wi-Fi HaLow) for sub-1 GHz sensors. 802.11ax brought it to 2.4, 5 and 6 GHz and added the broadcast form, and 802.11be added restricted TWT. [1][2]

![Legacy power save wakes for every DTIM beacon, while TWT wakes only for its service periods](../../assets/img/wifi/twt-vs-dtim.svg)

Four terms are enough to follow the rest:

| Term | Meaning |
|---|---|
| **Service period (SP)** | The window in which the station is awake and reachable |
| **Target Wake Time** | The TSF time at which an SP starts |
| **Wake interval** | The time from the start of one SP to the start of the next |
| **Nominal minimum wake duration** | How long the station promises to stay awake, unless the SP is ended early |

---

A TWT agreement restricts when the station must *listen*, not when it may *talk*. A station can still wake at any moment and send using normal EDCA. [1] The exception is an AP that sets **TWT Required** in its HE Operation element, which tells TWT-capable stations to keep their exchanges inside service periods.

---

### Individual, Broadcast and Restricted TWT

---

| | Individual TWT | Broadcast TWT | Restricted TWT (R-TWT) |
|---|---|---|---|
| Introduced in | 802.11ah, then Wi-Fi 6 | Wi-Fi 6 | Wi-Fi 7 |
| Who is in it | One station | A group that joins by ID | Members of a broadcast schedule |
| Where the schedule lives | In the setup exchange | In Beacons, so the AP can change it | In Beacons, with extra traffic information |
| Identifier | Flow ID, 0 to 7 | Broadcast TWT ID, 0 to 31 | Broadcast TWT ID |
| Must follow Beacons | No | Yes, those that carry its schedule | Yes |
| Main goal | Battery life | Scheduling many stations together | Bounded latency |

---

Individual TWT is the form most IoT chips and Linux drivers implement. Broadcast TWT suits an AP that wants to wake a group together and serve it with one OFDMA or MU-MIMO exchange. R-TWT has a different purpose altogether, and gets its own section below.

---

### Three Choices Inside an Agreement

---

Every agreement also picks one option from each of three pairs. They are independent of each other, and they are easy to mix up.

**Implicit or explicit: how is the next SP found?** With *implicit* TWT the station computes it, by adding the wake interval to the previous start time. With *explicit* TWT the AP has to announce each next start time. Implicit needs no extra frames, and it is the only kind some drivers accept.

**Announced or unannounced: does the station have to say it is awake?** With *announced* TWT the AP holds downlink data until the station sends a PS-Poll or a QoS Null frame. With *unannounced* TWT the AP may transmit as soon as the SP starts. Unannounced saves one exchange, but if the station is late or its clock has drifted, the AP transmits to a sleeping radio and spends airtime on retries.

**Trigger-enabled or not: who starts the uplink?** In a *trigger-enabled* SP the AP sends Trigger frames and the station answers in its assigned resource unit, with no contention. Otherwise the station contends with EDCA as usual.

| Use case | Sensible choice |
|---|---|
| Battery sensor that mostly sends | Implicit, announced, not trigger-enabled |
| Many stations served in one window | Implicit, trigger-enabled, broadcast |
| Regular downlink to a station with a good clock | Implicit, unannounced |

---

### The TWT Element, Bit by Bit

---

All negotiation uses one element, **element ID 216**. For individual TWT its length is always 15 octets. [3][4]

![Layout of the individual TWT element, with the Control and Request Type fields expanded](../../assets/img/wifi/twt-element.svg)

The two time fields are the ones people get wrong:

$$
T_{\text{wake interval}} = \text{mantissa} \times 2^{\text{exponent}} \ \mu s
$$

$$
T_{\text{wake duration}} = N \times 256\ \mu s \ \ (\text{or } N \times 1\ \text{TU})
$$

- The mantissa is 16 bits and the exponent is 5 bits, so intervals can range from microseconds to years. Not every interval is exact: 10 s becomes 39062 × 2⁸ = 9.999872 s.
- The wake duration is a single octet. In the default 256 µs unit it cannot exceed **65.28 ms**. The Wake Duration Unit bit switches to 1 TU (1.024 ms) and raises the limit to 261 ms, but support is optional.
- The Target Wake Time is an absolute value of the AP's **TSF timer**, not a delay from now.

In a broadcast TWT element the parameter set is different. The Target Wake Time shrinks to 2 octets (bits 10 to 25 of the TSF), the channel field disappears, and a 2-octet Broadcast TWT Info field carries the schedule ID and its persistence. One element can hold several parameter sets, and bit 5 of Request Type, which means *implicit* in the individual form, becomes the *last parameter set* marker. [4]

---

### Negotiation

---

TWT Setup, TWT Teardown and TWT Information are Action frames in the S1G category (22), with action codes 6, 7 and 11. The category name is a leftover from 802.11ah. The setup command in each frame states how firm the sender is:

| Value | Command | Sent by | Meaning |
|---|---|---|---|
| 0 | Request | STA | I want TWT, you choose the parameters |
| 1 | Suggest | STA | I prefer these parameters, but can accept others |
| 2 | Demand | STA | These parameters only |
| 4 | Accept | AP | Agreed, with the parameters in this frame |
| 5 | Alternate | AP | No agreement yet, here is a counter-offer |
| 6 | Dictate | AP | No agreement yet, and only these parameters are likely to be accepted |
| 7 | Reject | AP | No agreement |

---

(Value 3, Grouping, is used only by 802.11ah.)

The important detail is that **only Accept creates an agreement**. Alternate and Dictate look like success to a careless client, because they contain a full set of parameters, but the station must send a new request. A station that starts sleeping after a Dictate is asleep with an AP that believes it is awake.

![TWT setup in which the AP first dictates a longer wake duration and then accepts the second request](../../assets/img/wifi/twt-negotiation.svg)

---

#### A Request, Byte by Byte

---

Here is a station suggesting a 10 s interval with an 8.192 ms wake duration, implicit, announced and trigger-enabled:

```text
16              Category 22 (S1G)
06              Action 6 (TWT Setup)
01              Dialog token
d8 0f           Element ID 216, length 15
10              Control: individual, 256 us units, TWT Information frames disabled
33 20           Request Type 0x2033:
                  bit 0      = 1    sent by the requester
                  bits 1-3   = 1    Suggest
                  bit 4      = 1    trigger-enabled
                  bit 5      = 1    implicit
                  bit 6      = 0    announced
                  bits 7-9   = 0    flow ID
                  bits 10-14 = 8    exponent
                  bit 15     = 0    no protection
00 00 00 00
00 00 00 00     Target Wake Time: 0, the AP will choose
20              Wake duration 32 x 256 us = 8.192 ms
96 98           Mantissa 0x9896 = 39062
00              TWT channel: unused
```

This example returns in the Linux section, because the MediaTek `mt7915` driver does not accept it as it stands.

---

#### Pausing and Ending an Agreement

---

A **TWT Information** frame suspends an agreement, or resumes it at a new time, without renegotiation. This is useful for a sensor that suddenly has a firmware image to download. It works only if the peer did not set the *Info Frame Disabled* bit. A **TWT Teardown** frame carries a single octet naming the flow to delete, and bit 7 of that octet deletes all of them.

Inside an SP, the station does not always have to stay for the whole wake duration. The AP can end the SP early, for example with the EOSP bit in a QoS frame, and the station goes back to sleep.

---

### How Much Power It Really Saves

---

Nordic publishes unusually complete figures for the nRF7002, a Wi-Fi 6 companion chip. This is the radio alone at 2.4 GHz: [5]

| Mode | Average current |
|---|---|
| Legacy power save, DTIM 1 | 3.47 mA |
| Legacy power save, DTIM 3 | 1.12 mA |
| Legacy power save, DTIM 10 | 0.34 mA |
| TWT, 1 minute interval | 29.5 µA |
| TWT, 1 hour interval | 18.4 µA |
| TWT, 1 day interval | 18.2 µA |
| Sleep current, for reference | 15 µA |

---

The TWT rows assume an 8.192 ms wake duration and one 100 µs transmission. These numbers say more than "TWT is better". Average current is a fixed floor plus the charge of one wake spread over the interval:

$$
I_{avg} \approx I_{floor} + \frac{Q_{wake}}{T}
$$

From the 1 minute and 1 day rows, each TWT wake costs (29.5 − 18.2) µA × 60 s ≈ **678 µC**. Putting that back into the formula predicts 18.4 µA for 1 hour, which matches the datasheet. Doing the same for the DTIM rows gives roughly 340 µC per Beacon wake.

So on this chip **one TWT wake costs about twice as much as one Beacon wake**. TWT does not save power by making a wake cheaper. It saves power by making wakes rarer. Solving for the break-even interval:

| Compared with | TWT uses less current when the interval is longer than |
|---|---|
| DTIM 1 | about 0.2 s |
| DTIM 3 | about 0.6 s |
| DTIM 10 | about 2.1 s |

---

![Average radio current against wake interval for TWT, compared with DTIM 1, 3 and 10](../../assets/img/wifi/twt-current.svg)

<figure class="explainer" data-explainer="twt"></figure>

The planner uses that same fit, with the 60 mA receive current from the datasheet for longer or shorter wake durations. It is an estimate for one chip, so treat the shape as general and the numbers as specific.

Two lessons follow from the curve:

- **Returns flatten quickly.** Going from 1 minute to 1 hour saves 11 µA. Going from DTIM 3 to 1 minute saves 1,090 µA. Past a few minutes, the floor is all that is left.
- **The rest of the board sets the floor.** On NXP's RW61x, where the measurement covers the MCU as well, TWT draws 280 µA at 1 minute and still 220 µA at 30 minutes. [6] Fix the host's sleep current before tuning the interval.

The price is latency. A downlink packet that arrives at a random moment waits half a wake interval on average and a full one at worst. TWT is therefore a poor fit for anything that must react to a command, unless the user is happy to wait.

---

### Restricted TWT in Wi-Fi 7

---

Ordinary TWT tells stations when to wake, but it does not reserve the channel. At the start of an SP another station may be in the middle of a long TXOP, and the member simply waits. That is fine for a sensor and bad for a robot arm or a headset.

R-TWT builds on broadcast TWT and adds protection around the *start* of the SP: [2]

1. **Wi-Fi 7 stations that support R-TWT must end their TXOP before the SP starts**, unless they are members of it.
2. **The AP can schedule a Quiet interval of 1 TU** at the SP start, to silence stations that do not understand R-TWT.
3. **The schedule names its traffic.** A Restricted TWT Traffic Info field carries one bitmap of TIDs for downlink and one for uplink, so the SP serves the latency-sensitive traffic rather than whatever is queued.

![Restricted TWT: a non-member station ends its TXOP early and a quiet interval protects the start of the service period](../../assets/img/wifi/twt-restricted.svg)

The limits matter as much as the rules:

- **It protects the start, not the whole SP.** Once the SP is under way, a non-member may still contend. The AP gets its advantage from winning the channel first and then keeping control with Trigger frames.
- **Legacy stations are the weak point.** Not all of them respect Quiet elements.
- **It ends at the edge of the BSS.** A neighbouring AP on the same channel does not follow your schedule. Coordinating R-TWT between APs is one of the features being developed for Wi-Fi 8 (802.11bn).
- **Reserved time is taken from someone.** Every TXOP cut short and every half-used SP is airtime lost to other traffic.

A 2025 study by Mozaffariahrar et al. gives a feel for the gain. In ns-3, with up to 13 stations sending bulk traffic, scheduled access kept 99th-percentile latency inside its 20 ms (IoT) and 50 ms (real-time) targets. Legacy power save reached around 100 ms, and plain DCF went above 300 ms from 7 stations. The cost was clearly lower bulk throughput. [2]

Read that result with care. The authors *emulated* R-TWT by giving every station its own non-overlapping individual TWT, in one BSS with no legacy clients. It shows what a perfectly scheduled channel can do, which is an upper bound on what R-TWT delivers in a real building.

---

#### TWT and Multi-Link Operation

---

With MLO a station has several links that can sleep independently, so an agreement has to say where it applies. 802.11be uses the last two Control bits for this: one adds a **Link ID Bitmap** to the element, and the other marks an **aligned TWT**, where SPs on several links line up. A common design is to keep one link on a schedule for background traffic and wake the others only when throughput is needed.

---

### TWT in Linux

---

The code below is from the mainline kernel and hostap trees in December 2026.

---

#### AP Side: hostapd and mac80211

---

hostapd does not negotiate anything. It only advertises the capability and passes a flag to the driver: [7]

```ini
ieee80211ax=1
he_twt_responder=1        # default: advertise it if the driver supports it
he_twt_required=0         # 1 sets TWT Required in the HE Operation element
```

The exchange itself is handled in `net/mac80211/s1g.c`, and reading it shows exactly what a mac80211 AP can do: [3]

- **Broadcast TWT is always rejected.** The code comment says "broadcast TWT not supported yet".
- **TWT Information frames are not supported**, so mac80211 sets the *Info Frame Disabled* bit in every answer. Suspend and resume will not work with such an AP.
- Everything else goes to the driver's `add_twt_setup()` callback, which writes its verdict into the setup command.

Some drivers work differently. For example, `ath11k` leaves the negotiation to the firmware.

---

#### What the mt7915 Driver Decides

---

MediaTek's `mt7915` is a good example of real limits: [3]

| Check | Result |
|---|---|
| Broadcast, explicit, or 1 TU duration unit | Reject |
| Wake interval shorter than wake duration | Reject |
| 16 agreements already exist on the device, or 8 for this station | Reject |
| Same parameters as an existing agreement | Reject |
| Wake duration below 64 × 256 µs = **16.384 ms** | **Dictate**, with 64 |
| Request or Suggest | Accept, with a start time chosen by the driver |
| Demand | Accept, with the station's own start time |

---

The example request above asks for 32 units, so this AP answers with Dictate and Request Type `0x203c`. The station has to ask again with 64 units, and then it receives Accept (`0x2038`). This is the exchange in the negotiation figure.

For a Request or Suggest, the driver looks for a free slot and places service periods one after another. The slot is an offset within each flow's *own* interval, so two flows with different intervals can still drift into each other and overlap. If collisions matter, give all stations the same interval.

To see the active agreements on an mt76 AP:

```bash
cat /sys/kernel/debug/ieee80211/phy0/mt76/twt_stats
```

Each row shows the exponent, mantissa, duration and TSF start, plus flags: `s` (scheduled by the driver) or `u`, `p` protected, `t` trigger-enabled, `a` announced.

---

#### Station Side

---

Mainline Linux has no general API for a station to manage TWT. mac80211 ignores received TWT Action frames unless the interface is an AP, and client chips handle it in firmware or through vendor commands. wpa_supplicant does have a command that sends a raw setup frame, but only when it is built with `CONFIG_TESTING_OPTIONS`: [7]

```bash
wpa_cli -i wlan0 twt_setup dialog=1 setup_cmd=1 exponent=8 mantissa=39062 \
        min_twt=32 trigger=1 implicit=1 flow_type=0 flow_id=0

wpa_cli -i wlan0 twt_teardown flags=0     # flow ID 0
```

It sends exactly the bytes decoded earlier. That makes it good for testing how an AP answers, but it does not make the station's radio sleep on the schedule.

For a working requester, use an IoT platform. ESP-IDF provides `esp_wifi_sta_itwt_setup()` and `esp_wifi_sta_itwt_suspend()` on the ESP32-C6 and related chips [8], and Zephyr has a shell command that takes both values in microseconds: [9]

```bash
wifi twt quick_setup 65280 60000000      # 65.28 ms awake, every 60 s
```

---

### Why Long Intervals Break

---

A 1 minute interval usually works the first time. A 10 minute interval often ends in a disconnection, and the cause is rarely TWT itself.

**Group key rotation.** When hostapd renews the group key, it sends an EAPOL-Key frame to each station and by default tries 4 times, with timeouts of 0.5 to 1 s. A station that does not answer within about four seconds is disconnected. This timer knows nothing about TWT. A station with a longer interval can be asleep for the whole window and lose its connection at each rekey, once a day with CCMP and the default settings, or whenever `wpa_group_rekey` fires if you made it shorter. `no_disconnect_on_group_keyerror=1`, together with BSS max idle management, avoids the disconnection, but the station then misses the new key until it next reconnects. [7]

**Inactivity timeout.** hostapd probes a station that has been silent for `ap_max_inactivity`, 300 s by default, and removes it if the probe is not acknowledged. Any interval close to or above 5 minutes needs a larger value or a keep-alive from the station.

**Clock drift.** Both sides count time with their own crystals. At 33 ppm, the sum of tolerance and stability the nRF7002 datasheet specifies for its crystal, the error is about 20 ms after 10 minutes and 119 ms after an hour, before counting the AP's own error. An 8 ms wake window is then long gone when the station opens its eyes. Long-interval clients have to wake early, or hear a Beacon first to correct their TSF. ESP-IDF has a probe function for exactly this, and Zephyr has a wake-ahead parameter.

**Broadcast traffic.** A station that skips DTIM Beacons does not hear ARP requests, so other hosts cannot find it once their ARP entry expires. Enable proxy ARP on the AP, or let the station always start the conversation. mDNS discovery and Wake-on-LAN style tricks fail for the same reason.

**Timers above Wi-Fi.** NAT and firewall state, MQTT keep-alives and TCP retransmission timers are all unaware of TWT. A server that expects an answer in 5 s will give up on a station that is reachable once a minute. Set the application keep-alive longer than the wake interval, and the NAT timeout longer than the keep-alive.

---

#### Security

---

S1G Action frames are not on the list of *robust* management frames, so PMF (802.11w) does not protect ordinary TWT Setup and Teardown frames. An attacker in range can forge a teardown, and the two sides then disagree about the schedule. The standard answers with **protected TWT**: the same exchanges in the Protected S1G category (23), negotiated with a bit in the RSNXE. Support is still limited, so check for that bit before relying on it. See [MRSNO](/blog/mrsno/) for how the RSNXE is advertised.

---

### Capturing and Troubleshooting

---

TWT setup happens in the clear with ordinary S1G frames, so a monitor-mode capture is enough. Useful Wireshark display filters: [4]

| What | Filter |
|---|---|
| All TWT Action frames | `wlan.fixed.category_code == 22 && wlan.s1g.action in {6, 7, 11}` |
| AP answers that are not Accept | `wlan.twt.requester == 0 && wlan.twt.setup_cmd != 4` |
| Broadcast schedules in Beacons | `wlan.fc.type_subtype == 0x08 && wlan.tag.number == 216` |
| APs that can be a TWT responder | `wlan.ext_tag.he_mac_cap.twt_rsp_support == 1` |
| APs that require TWT | `wlan.ext_tag.he_operation.twt_required == 1` |

---

| Symptom | Likely cause |
|---|---|
| No answer to TWT Setup | The AP does not advertise TWT responder support, or `he_twt_responder=0` |
| AP always answers Dictate | Wake duration is below the AP's minimum. Retry with the dictated values |
| Reject for a reasonable request | Explicit or broadcast TWT, the 1 TU unit, or the AP's agreement table is full |
| Agreement is fine but current stays high | The host or another peripheral is not sleeping, or the wake duration is far longer than needed |
| High retry rate at each SP start | Clock drift with unannounced TWT. Use announced, or wake earlier |
| Disconnection at a regular time of day | Group key rotation |
| Disconnection after about 5 minutes | `ap_max_inactivity`, or a NAT or broker timeout |
| Commands arrive in bursts, very late | Working as designed. The wake interval is too long for this application |

---

### Choosing Parameters

---

1. **Start from latency, not from power.** The longest acceptable delay for downlink is your wake interval.
2. **Check that it is worth it.** Below a second or two, legacy power save with a higher DTIM can use as little power, with less to go wrong.
3. **Size the wake duration for a bad day.** Allow for contention, retries and one full request and response. 16 to 65 ms is a safe starting range, and an AP that ends the SP early makes the extra time cheap.
4. **Prefer implicit, announced, individual TWT** unless you know the AP supports more.
5. **Use Suggest, and handle Dictate and Alternate** by asking again.
6. **Stop at a few minutes.** Longer intervals save almost nothing and run into every timer listed above.

---

### Summary

---

1. TWT replaces "wake for every DTIM" with an agreed schedule, defined by a start time in the AP's TSF, a wake interval and a minimum wake duration.
2. Individual TWT is for battery life, broadcast TWT is for scheduling groups, and restricted TWT is for latency.
3. Only Accept creates an agreement. Dictate and Alternate are counter-offers that need a new request.
4. The saving comes from waking less often, not from cheaper wakes. Most of it is reached by an interval of about one minute.
5. R-TWT protects the start of a service period from Wi-Fi 7 stations, but not completely from legacy stations, and not at all from neighbouring networks.
6. A mac80211 AP supports individual TWT only, and the driver adds its own limits, so test against the AP you will deploy with.
7. Long intervals usually fail because of group rekeying, inactivity timeouts, clock drift and ARP, not because of TWT.

---

### References

---

[1] M. Nurchis and B. Bellalta, "Target Wake Time: Scheduled access in IEEE 802.11ax WLANs," arXiv:1804.07717, 2018. https://arxiv.org/abs/1804.07717 \
[2] E. Mozaffariahrar et al., "R-TWT in Wi-Fi 7 and Beyond: Enabling Bounded Latency, Energy Efficiency, and Reliability," 2025. https://zenodo.org/records/17078587 \
[3] Linux kernel source (mainline, December 2026): `include/linux/ieee80211-he.h`, `net/mac80211/s1g.c`, `net/mac80211/rx.c`, `drivers/net/wireless/mediatek/mt76/mt7915/mac.c`. https://github.com/torvalds/linux \
[4] Wireshark source, `epan/dissectors/packet-ieee80211.c`. https://github.com/wireshark/wireshark \
[5] Nordic Semiconductor, nRF7002 Product Specification v1.1, Table 14 "Current consumption". https://media.distrelec.com/Web/Downloads/_m/an/NRF7002-QFAA-R_eng_man.pdf \
[6] NXP, AN14111 "Target Wake Time (TWT) on NXP Platforms with FreeRTOS," Rev. 3.0, August 2026. https://nxp.com/docs/en/application-note/AN14111.pdf \
[7] hostapd / wpa_supplicant source (snapshot 2026-12-16): `hostapd/hostapd.conf`, `src/ap/wpa_auth.c`, `wpa_supplicant/twt.c`. https://w1.fi/cgit/hostap/ \
[8] Espressif, ESP-IDF `esp_wifi_he.h` and the iTWT example. https://github.com/espressif/esp-idf/tree/master/examples/wifi/itwt \
[9] Zephyr Project, Wi-Fi shell. https://github.com/zephyrproject-rtos/zephyr/blob/main/subsys/net/l2/wifi/wifi_shell.c
