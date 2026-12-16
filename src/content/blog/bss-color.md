---
title: 'BSS Color in Wi-Fi: What It Does and When It Helps'
description: 'BSS color and OBSS PD spatial reuse explained: how a 6-bit color is used, why color alone does not raise throughput, the power price of ignoring a neighbour, when reuse wins or loses, color collisions and changes, hostapd, OpenWrt and driver behaviour, capture filters and troubleshooting.'
pubDate: 'December 16 2026'
heroImage: '../../assets/hero/bss-color.jpg'
category: 'Wi-Fi'
---

BSS color is often sold as the feature that solves crowded Wi-Fi: give every network a color, and neighbours stop disturbing each other. The truth is smaller and more interesting. **A color changes nothing by itself.** It is a label that lets a device recognise a foreign frame very early. What the device then does with that knowledge is a second feature, *spatial reuse*, and it comes with a price.

Many networks have colors switched on and spatial reuse switched off, sometimes without the owner knowing. This post explains both parts, calculates when reuse really helps, and shows what Linux access points do. For the problem being solved, start with [Co-Channel Interference](/blog/cci/).

---

### The Problem: Too Polite

---

Wi-Fi devices listen before they transmit. If a device detects a Wi-Fi preamble at about −82 dBm or stronger on a 20 MHz channel, it waits until that frame is over.

Inside one network this is exactly right: two devices talking to the same AP at once would collide. Between networks it is often too careful. A frame from the office next door may arrive at −75 dBm, while your own client is 3 metres away and receives you at −40 dBm. Both transmissions could succeed at the same time. The old rule does not allow it.

To be less polite with strangers only, a device must first know **who is a stranger**, and quickly.

---

### What BSS Color Is

---

A BSS color is a number from **1 to 63**, chosen by the AP. It is sent in the physical header of every Wi-Fi 6 frame (HE-SIG-A) and every Wi-Fi 7 frame (U-SIG). The idea appeared first in 802.11ah, the long-range Wi-Fi for sensors.

Why not use the BSSID? Because that is in the MAC header, which comes later, at the data rate of the frame. A distant device often cannot decode it. The color comes in the first microseconds, at the most robust rate.

---

#### One Octet in the Beacon

---

The AP announces its color in the HE Operation element:

```text
BSS Color Information = 0x2a
  bits 0-5 = 42    BSS color
  bit 6    = 0     partial BSS color
  bit 7    = 0     BSS color disabled (0 means it is in use)
```

So `0xaa` means "my color is 42, but do not use it". An AP uses this state when it finds a problem, as we will see.

---

#### Frames Without a Color

---

Wi-Fi 4 and Wi-Fi 5 frames carry no color. A Wi-Fi 6 device can still sort some of them, by Group ID and Partial AID in Wi-Fi 5 frames, or by the BSSID in the MAC header if it can decode it. [1] But an old device that *receives* does not understand colors at all. It waits for everybody, as before.

---

### Three Decisions That Use the Color

---

![How a Wi-Fi 6 device decides what to do with a detected frame](../../assets/img/wifi/bc-decision.svg)

---

#### 1. Which NAV to Set

---

The NAV is the timer that keeps a device silent while others use the channel. A Wi-Fi 6 device has **two**: one for its own BSS and one for everybody else. It can transmit only when both are zero.

The reason is a subtle bug in the old design. With a single NAV, a CF-End frame from a neighbour, which means "my reservation is over", could also cancel the reservation of your own AP. With two, it clears only the one it belongs to. [1]

---

#### 2. Whether to Sleep

---

If a frame has my color and is addressed to somebody else, my own AP is busy, and nothing can arrive for me until the frame ends. A client can switch off its receiver for that short time.

---

#### 3. Whether to Ignore It

---

This is the famous one. If a frame has a foreign color and is **weak enough**, the device may ignore it and continue its countdown, as if the channel were free. The limit for "weak enough" is the **OBSS PD level**, between −82 and −62 dBm for 20 MHz.

Only this third decision can increase total throughput, and it is optional.

---

### The Price: Power

---

If everyone simply ignored weak neighbours, everyone's noise would rise. So the rule says: **the more you ignore, the more quietly you must speak.** [1] [2]

$$
P_{max} = P_{ref} - (\text{OBSS\_PD} + 82)
$$

$P_{ref}$ is 21 dBm, or 25 dBm for an AP with three or more spatial streams. Every extra dB of tolerance costs one dB of power:

![Maximum transmit power against the OBSS PD level](../../assets/img/wifi/bc-power.svg)

At the most aggressive level, −62 dBm, a small AP may transmit at only **1 dBm**. This is the reason spatial reuse is not a free gift.

The limit applies to the transmission that uses the opportunity, not to the AP's normal traffic. And the network that started first does not lower its power. It does not even know that somebody is transmitting on top of it.

---

### When Does It Help?

---

I calculated a simple case: two APs on the same 20 MHz channel, each with one client, both sending downlink as fast as they can. Either they take turns, or AP1 ignores AP2 and transmits at reduced power. Try it:

![Total throughput with spatial reuse compared with taking turns](../../assets/img/wifi/bc-gain.svg)

<figure class="explainer" data-explainer="color"></figure>

The results, with the best OBSS PD level chosen for each point:

| Distance between APs | Client at 3 m | Client at 6 m | Client at 10 m |
|---|---|---|---|
| 20 m | 1.00× | 0.80× | 0.36× |
| 25 m | 1.18× | 1.00× | 0.60× |
| 30 m | 1.36× | 1.06× | 0.72× |
| 35 m | 1.48× | 1.18× | 0.80× |
| 40 m | 1.60× | 1.26× | 0.90× |
| 45 m | 1.72× | 1.38× | 1.00× |

---

Three lessons:

1. **Reuse is for clients near their AP.** They have signal to spare and can afford the lower power. A client at the cell edge needs every dB, and loses badly.
2. **The APs must be far apart, but not too far.** If they are close, they are too loud for each other. If they are beyond the −82 dBm range, they never waited in the first place.
3. **The gain is far below 2×.** AP1's client gets a low rate because of the reduced power.

This is a model with an indoor path loss formula, perfect rate selection, and each client on the side facing the other AP, which is the worst place. Real gains depend on walls, traffic and how well the AP picks a rate for a transmission that has a different power and different interference each time. A good AP should decide **per client**, not once for the whole cell.

---

#### What the Studies Say

---

I looked for measurements on commercial access points and did not find any. The evidence is mostly simulation, and it disagrees:

- Wilhelmi et al. found large gains for one network using reuse in dense, busy scenarios, with little harm to its neighbours. They chose the best threshold for every case, so their numbers are an upper limit. [3]
- The same group showed that reuse can benefit the *neighbour* more than the AP that uses it. Because AP1 now transmits quietly, AP2 no longer hears it and stops waiting. [1]
- A 2026 study of 6 GHz looked at a low-power indoor AP next to a standard-power AP. Raising the OBSS PD level at the weaker AP did **not** help, and more aggressive levels made its throughput worse. [4]

The last one is an important warning. Spatial reuse works between equals. Against a much stronger neighbour, ignoring it only means transmitting into its interference.

---

### Telling Clients the Rules

---

The AP announces its policy in the **Spatial Reuse Parameter Set** element. This one allows reuse up to −72 dBm:

```text
ff 03 27 05 0a
ff           Element ID (extension)
03           Length
27           Extension ID 39, Spatial Reuse Parameter Set
05           SR Control
               bit 0 = 1   PSR not allowed
               bit 1 = 0   OBSS PD reuse is allowed
               bit 2 = 1   an offset follows
               bit 3 = 0   no group information
0a           Offset 10: limit is -82 + 10 = -72 dBm
```

Two terms in there need an explanation:

- **SRG (Spatial Reuse Group)** is a list of colors, usually the APs of the same operator, that gets its own OBSS PD range. You can be more tolerant with your own APs, whose power you control, or more careful with them.
- **PSR (Parameterized Spatial Reuse)** is a different method for uplink. The AP says in its Trigger frame how much interference it can accept, and a neighbour may transmit if it stays below that. It is more precise, and needs support on both sides.

---

### Color Collisions

---

There are only 63 colors, and APs usually choose at random. The chance of sharing a color grows fast:

| Networks in range (including yours), random colors | Some two networks share a color | One of them shares *yours* |
|---|---|---|
| 5 | 15% | 6% |
| 10 | 53% | 13% |
| 20 | 97% | 26% |
| 30 | about 100% | 37% |

When a neighbour has your color, its frames look like your own. Your devices always wait for them, so spatial reuse stops working between the two networks. Clients may also sleep or set the wrong NAV because of them. Nothing breaks completely, which is why nobody notices.

---

#### How Linux Handles It

---

The kernel compares the color in every Beacon it receives from other networks with its own, unless the hardware does this alone. On a match it informs hostapd. [5] Then: [6]

1. hostapd waits. The collision must continue for at least **50 seconds**, so a passing hotspot causes no change.
2. It picks a new random color that is not in the reported list. If no color is free, it turns coloring off.
3. It sends a **BSS Color Change Announcement** with a countdown of 10 Beacons, about one second. During this time the color is marked as disabled.
4. All BSSs on the radio switch together, because they share one color.

There is a weakness. The kernel's software check reports only the color that collided, so the new random color can hit *another* neighbour. OpenWrt carries its own patch that learns the colors in use from received Beacons. [7]

Clients do not need to reconnect for a color change. A client that misses the announcement will learn the new color from the next Beacon.

---

### Linux Access Points: On, but Not Really On

---

#### OpenWrt's Default

---

OpenWrt turns BSS color on by default, with a random value. It also sets `he_spr_sr_control` to **3**. [7] Look at the bits: 3 means bit 0 and bit 1 are set, so *PSR is not allowed* and *OBSS PD reuse is not allowed*.

In other words, the default announces a color and tells clients not to use it for reuse. This is a careful and reasonable choice. But it means that "BSS coloring: enabled" in the settings says nothing about throughput.

To allow reuse up to −72 dBm:

```bash
uci set wireless.radio1.he_bss_color='42'                        # or leave it random
uci set wireless.radio1.he_spr_sr_control='1'                    # clear bit 1
uci set wireless.radio1.he_spr_non_srg_obss_pd_max_offset='10'   # -82 + 10 = -72 dBm
uci commit wireless && wifi reload
```

---

#### hostapd

---

In plain hostapd, color is **disabled** unless you set it: [6]

```ini
he_bss_color=42
he_spr_sr_control=5
he_spr_non_srg_obss_pd_max_offset=10
```

```bash
hostapd_cli status | grep color
hostapd_cli color_change 17      # change with an announcement
hostapd_cli color_change 0       # turn it off
```

---

#### What the Driver Does With It

---

The configuration is a request, and drivers treat it differently: [5]

- **ath11k** (Qualcomm) passes the thresholds to the firmware. It also has counters, which are the best evidence you can get: the number of reuse opportunities, tries and successes. They are in the `htt_stats` file in debugfs, type 23.
- **mt7915** (MediaTek) has a module parameter, `sr_scene_detect`, which is **on by default**. Then the firmware chooses the threshold itself, and the driver returns before it sends your OBSS PD values. To use your own, load the module with `sr_scene_detect=0`.
- **Linux clients:** for a station, mac80211 marks spatial reuse as enabled only when the AP's element contains *SRG* information. The simple element shown above does not set that flag, and it is then up to the driver.

I read this in the source code and did not test it on hardware. It shows why two APs with the same settings can behave differently.

---

### Seeing It in a Capture

---

| What | Wireshark filter |
|---|---|
| Color announced by an AP | `wlan.ext_tag.bss_color_information.bss_color == 42` |
| APs with color disabled | `wlan.ext_tag.bss_color_information.bss_color_disabled == 1` |
| Color in a Wi-Fi 6 frame | `radiotap.he.data_3.bss_color == 42` |
| Color in a Wi-Fi 7 frame | `radiotap.u_sig.common.bss_color == 42` |
| Color change announcements | `wlan.ext_tag.bss_color_change.new_bss_color` |
| APs that allow OBSS PD reuse | `wlan.ext_tag.spatial_reuse.sr_control.non_srg_obss_pd_sr_dis == 0` |

The radiotap filters work only if the capture card reports these fields. [8]

To prove that reuse *happens*, a list of colors is not enough. You need two frames from different networks that overlap in time, and one sniffer usually decodes only the stronger one. Driver counters are more useful.

---

### Troubleshooting

---

| Symptom | Likely cause |
|---|---|
| Color is enabled, no change in throughput | Normal. Reuse is disabled in SR Control, or the clients are old |
| Reuse is enabled, still no change | Neighbours are stronger than the OBSS PD level, the neighbour has your color, or the firmware ignores your values |
| Throughput is lower with reuse on | Clients are at the cell edge, or the neighbour is much stronger. Lower the offset or turn reuse off |
| More retries after enabling | Transmissions overlap that should not. Same action |
| Color changes again and again | Many networks in range. Set fixed colors on your own APs |
| Color shows as disabled | A change is in progress, no color was free, or plain hostapd without `he_bss_color` |
| An old client has problems with a new AP | Some early drivers handled Wi-Fi 6 elements badly. Test with color disabled, and update the driver |

To test fairly, load **both** networks at the same time and add the two results. With an idle neighbour there is nothing to reuse.

---

### Practical Advice

---

1. **Channel plan first.** Two APs on different channels do not share airtime at all. That is better than any spatial reuse. Use it when you have run out of channels, typically in 2.4 GHz or with wide channels.
2. **Then reduce power.** Smaller cells with equal power gain more, for every client generation.
3. **Leave color on.** It costs nothing, and it helps the two NAVs and client power saving.
4. **Give your own APs different colors** when they share a channel. With a controller, let it assign them.
5. **Enable reuse only with a reason:** many Wi-Fi 6 or newer clients, close to their APs, and similar power everywhere. Begin with an offset of 6 to 10 dB, not 20, and measure the total of all cells.
6. **Do not use it against a stronger neighbour**, such as a standard-power AP in 6 GHz.

#### What Comes Next

With OBSS PD, each AP guesses alone. Wi-Fi 8 (802.11bn) is working on **coordinated spatial reuse**, where APs agree on who transmits and at what power before they do it. That removes the main weakness shown in this post: AP1 deciding without knowing what its transmission does to AP2's client.

---

### Summary

---

1. A BSS color is a 6-bit label in the physical header. It tells a device early whether a frame is from its own network.
2. It is used to choose between two NAVs, to save power, and to decide whether a foreign frame can be ignored.
3. Only the last use, OBSS PD spatial reuse, can raise throughput. It costs one dB of power for each dB of tolerance.
4. Reuse helps clients near their AP, and hurts clients at the edge or next to a stronger network.
5. With random colors and 10 networks in range, there is a 13% chance that a neighbour has yours.
6. OpenWrt announces a color but does not allow reuse by default, and drivers may replace your values with their own.
7. Channel planning and power control come first. Spatial reuse is the fine adjustment afterwards.

---

### References

---

[1] F. Wilhelmi, S. Barrachina-Muñoz, C. Cano, I. Selinis and B. Bellalta, "Spatial Reuse in IEEE 802.11ax WLANs," arXiv:1907.04141, 2021. https://arxiv.org/abs/1907.04141 \
[2] IEEE Std 802.11-2024, clause 26.10 (spatial reuse operation). I did not have the text. The rules here follow [1]. \
[3] F. Wilhelmi, S. Barrachina-Muñoz and B. Bellalta, "On the Performance of the Spatial Reuse Operation in IEEE 802.11ax WLANs," arXiv:1906.08063, 2019. https://arxiv.org/abs/1906.08063 \
[4] H. Nasiri, S. Dogan-Tusha, F. A. Gatsi and M. Ghosh, "Wi-Fi Self-Coexistence in the 6 GHz Band: An ns-3 Evaluation of LPI and SP Usage," arXiv:2606.13711, 2026. https://arxiv.org/abs/2606.13711 \
[5] Linux kernel source (mainline, December 2026): `net/mac80211/rx.c`, `cfg.c`, `he.c`, `drivers/net/wireless/ath/ath11k/`, `drivers/net/wireless/mediatek/mt76/mt7915/mcu.c`. https://github.com/torvalds/linux \
[6] hostapd source (snapshot 2026-12-16): `src/ap/hostapd.c`, `src/ap/ieee802_11_he.c`, `hostapd/hostapd.conf`. https://w1.fi/cgit/hostap/ \
[7] OpenWrt source (December 2026): `wifi-scripts` and `hostapd` packages. https://github.com/openwrt/openwrt/tree/main/package/network \
[8] Wireshark source, `packet-ieee80211.c` and `packet-ieee80211-radiotap.c`. https://github.com/wireshark/wireshark
