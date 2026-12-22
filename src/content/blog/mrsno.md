---
title: 'Multiple RSN Overriding (MRSNO) & RSNO in Wi-Fi 7'
description: 'How the RSN Override (RSNOE), RSN Override 2 (RSNO2E) and RSNXE Override (RSNXOE) elements let one Wi-Fi 7 AP advertise WPA2, WPA3 and SAE-EXT-KEY security from a single BSS, and across every link of an AP MLD, without breaking older clients. With a captured, byte-by-byte analysis of three clients joining one AP MLD.'
pubDate: 'November 25 2026'
updatedDate: 'December 22 2026'
heroImage: '../../assets/hero/wpa3.jpg'
category: 'Wi-Fi'
---

Wi-Fi 7 (802.11be) requires a new, stronger security baseline for EHT and MLO: the SAE-EXT-KEY AKM and GCMP-256 encryption. Simply adding those to the standard RSN Information Element alongside everything older clients already expect turned out to break real deployed devices. RSN Overriding is the Wi-Fi Alliance's fix: let the AP keep publishing a small, boring RSNE that legacy clients have always coped with, and push the new, stronger options into separate elements that only capable clients look at. Multiple RSN Overriding (MRSNO) is what happens when the AP does this more than once at the same time, and consistently across every link of a multi-link device, so that WPA2, WPA3 and Wi-Fi 7 clients all connect correctly to one SSID. This post walks through the mechanism in depth: the elements, the selection rule, the anti-downgrade check, and why MLO needs it specifically. It ends with a real capture of a Wi-Fi 7, a Wi-Fi 6 and a WPA2 client joining one AP MLD, analysed frame by frame. For the background this builds on, see [Wi-Fi 7](/blog/wifi7/), [WPA3](/blog/wpa3/) and [Wi-Fi Overview](/blog/wifi-overview/).

---

### Why Wi-Fi 7 Needed a New Mechanism

---

IEEE 802.11 added an AKM suite that Wi-Fi 7 builds on: **SAE-EXT-KEY** (AKM 24). Plain SAE (AKM 8) always derives its keys with SHA-256 and fixed key lengths, whatever Diffie-Hellman group was used. SAE-EXT-KEY picks the hash and the key lengths from the SAE group (SHA-256 for group 19, SHA-384 for group 20, SHA-512 for group 21), so a 384-bit group really delivers 192-bit strength end to end. [4]

Wi-Fi CERTIFIED 7 turns this into a baseline for WPA3-Personal on EHT and MLO: the AP must offer AKM 24 with **GCMP-256** as the pairwise cipher, management frame protection must be *required* (not just capable), SAE must use hash-to-element (H2E), and beacon protection is enabled. The AKM 24 requirement applies on every link of an AP MLD, whichever band it is on. [1][2]

| AKM suite (00-0F-AC:x) | Name | Introduced for |
|---|---|---|
| 2 | PSK | WPA2-Personal |
| 8 | SAE | WPA3-Personal |
| 9 | FT-SAE | WPA3-Personal with 802.11r |
| 24 | SAE-EXT-KEY | Wi-Fi 7 (802.11be), required for EHT/MLO |
| 25 | FT-SAE-EXT-KEY | Wi-Fi 7 with 802.11r |

---

| Cipher suite (00-0F-AC:x) | Name | Notes |
|---|---|---|
| 4 | CCMP-128 | WPA2/WPA3 default |
| 8 | GCMP-128 | Default for 60 GHz (DMG), optional elsewhere |
| 9 | GCMP-256 | Required pairwise cipher for Wi-Fi 7 EHT/MLO; also WPA3-Enterprise 192-bit |
| 10 | CCMP-256 | 256-bit CCMP, defined but rarely deployed |

---

The obvious approach, putting AKM 2, 8 and 24 and both CCMP and GCMP ciphers into one RSNE, is exactly what broke in the field. The Wi-Fi Alliance's February 2025 technical note on this problem lists real interoperability failures: [1]

- Some WPA2 client stacks will only associate if the AP advertises a **single** AKM.
- Some will not connect if **more than two** AKMs are advertised.
- Some will not connect if **two or more** pairwise cipher suites are advertised.
- Some clients copy fields straight out of the AP's RSNE instead of selecting from their own configured profile, so they end up negotiating capabilities they don't actually support.
- Some clients and APs cannot parse an EAPOL-Key frame that carries an RSNXE at all, and simply fail the 4-way handshake.

None of this is a theoretical parsing edge case; it is shipped firmware. The fix the WFA settled on isn't "write better parsers" (though the spec does also tighten the parsing rules), it's structural: stop putting every option in one element.

---

### RSN Override Elements: RSNOE, RSNO2E, RSNXOE

---

RSN Overriding adds three new elements, defined by the WPA3 Specification on top of the IEEE 802.11 RSNE/RSNXE framework: [1][2]

| Element | Carries | Who reads it |
|---|---|---|
| **RSNE** (existing) | The baseline profile, kept deliberately small | Every 802.11 device |
| **RSNOE** — RSN Override | A second, usually stronger profile (e.g. WPA3-SAE) | STAs that implement RSN overriding |
| **RSNO2E** — RSN Override 2 | A third profile, narrowed to exactly the Wi-Fi 7/MLO requirement (SAE-EXT-KEY + GCMP-256) | Wi-Fi 7 and MLO STAs |
| **RSNXOE** — RSNXE Override | Extended RSN capabilities (SAE H2E, SAE-PK, protected TWT and similar) for the overridden profiles | Paired with RSNOE/RSNO2E only |

---

All four new elements are Wi-Fi Alliance **vendor-specific elements** (element ID 221) under the WFA OUI `50-6F-9A`. The OUI type byte tells them apart, and hostapd uses the same values: [7]

| OUI type | Element / KDE | Where it appears |
|---|---|---|
| `0x29` | RSNE Override (RSNOE) | Beacon, Probe Response, EAPOL-Key message 3 |
| `0x2A` | RSNE Override 2 (RSNO2E) | Beacon, Probe Response, EAPOL-Key message 3 |
| `0x2B` | RSNXE Override (RSNXOE) | Beacon, Probe Response, EAPOL-Key message 3 |
| `0x2C` | RSN Selection | (Re)Association Request, EAPOL-Key message 2 |
| `0x2D` | RSN Override Link KDE | EAPOL-Key message 3 for MLO, one per link |

The body of RSNOE and RSNO2E uses the same layout as an RSNE (version, group cipher, pairwise list, AKM list, RSN capabilities), and the body of RSNXOE uses the same layout as an RSNXE. The RSN Selection element is one octet: `0` = RSNE, `1` = RSNOE, `2` = RSNO2E.

A device that has never heard of RSNOE/RSNO2E/RSNXOE does not need to: per ordinary 802.11 element-parsing rules, an unrecognized element ID is simply skipped. That is the entire trick. The AP keeps its RSNE tiny and compatible, and layers the modern options on top where only capable clients look.

A few hard rules from the spec keep this from becoming its own mess: [1]

- An AP **MUST NOT** include an RSNXOE unless it also advertises an RSNOE or an RSNO2E — an override of the extended capabilities only makes sense alongside an overridden RSN profile.
- An AP **MUST** advertise the same RSNE/RSNOE/RSNO2E/RSNXE/RSNXOE on a given channel in both Beacon and Probe Response frames.
- An AP **MUST NOT** advertise cipher suites or, in the 6 GHz band, AKM suites that the WPA3 specification or 802.11 standard forbid there.

![Beacon frame carrying RSNE, RSNOE, RSNO2E and RSNXOE, and which client reads which element](../../assets/img/wifi/mrsno-elements.svg)

---

### Multiple RSN Overriding (MRSNO): One Beacon, Three Audiences

---

"Multiple" in MRSNO means the AP is overriding more than once at the same time: RSNE *and* RSNOE *and* RSNO2E, all live in the same Beacon, each aimed at a different population of clients on one SSID.

| Client | Element it uses | AKM | Pairwise cipher |
|---|---|---|---|
| Legacy WPA2 STA | RSNE | PSK (2) | CCMP-128 |
| WPA3 STA (Wi-Fi 5/6/6E) | RSNOE | SAE (8) | CCMP-128 or GCMP-256 |
| Wi-Fi 7 SLO (Single-Link Operation) or MLO STA | RSNO2E | SAE-EXT-KEY (24) | GCMP-256 |

---

Two selection rules make this safe rather than just "pick whatever looks strongest":

- **A STA connects only using the profile it is configured for.** It does not grab the strongest element it can parse; it picks an element whose AKM and cipher match the network profile it already holds (SAE-EXT-KEY, SAE or PSK).
- **A STA MUST use fields from exactly one element.** It cannot mix, say, the AKM from RSNO2E with a cipher list copied from RSNOE. Whichever element it selects, it uses wholesale. [1]

wpa_supplicant shows how this looks in code (`wpa_bss_get_rsne()` in `wpa_supplicant/bss.c`). When RSN overriding is enabled, it checks the elements in a fixed order and takes the first one that matches the network profile: [7]

1. **RSNO2E**, if the profile supports its AKM and cipher. For an MLO association it is used only if the AP also advertises an RSNXOE; RSNO2E without RSNXOE is ignored for MLO.
2. **RSNOE**, for single-link associations only.
3. **RSNE**, the fallback in every other case.

How the STA tells the AP which element it used matters just as much as the elements themselves, and that's the subject of the next section.

---

### RSN Selection Element and the Anti-Downgrade Check

---

A STA using RSN overriding still sends an ordinary **RSNE** in its (Re)Association Request, filled in with the AKM and cipher it chose. It does not echo the RSNOE/RSNO2E/RSNXOE. Next to that RSNE it adds the one-octet **RSN Selection element**, which says *which* advertised element the choice came from, and repeats it as a KDE in message 2 of the 4-way handshake. [1]

Message 2 also carries a quieter signal: the **SNonce cookie**. The STA overwrites the last six octets of its random SNonce with the WFA OUI and the value `00 00 29`. That tells the AP the STA understands RSN overriding, so the AP includes the override elements in message 3 for the STA to verify. For a STA without the cookie, hostapd strips them out of message 3, so a client that did not use overriding gets exactly the message 3 it would have seen before the feature existed. [7]

That alone would not stop an on-path attacker from quietly stripping the RSNOE/RSNO2E out of the frames it forwards, hoping the STA falls back to the weaker base RSNE without noticing. The spec closes that gap with explicit consistency checks instead of trusting the advertisement once:

- The AP checks that the RSN Selection element in the (Re)Association Request matches the one in message 2, and that the SNonce cookie and the RSN Selection KDE appear together or not at all. Any mismatch aborts the 4-way handshake. In hostapd this is the check in `wpa_auth.c` that logs the two RSN Selection values when it fails.
- The STA checks that the RSNE (and, where used, RSNOE/RSNO2E/RSNXE/RSNXOE) carried in message 3 are **byte-identical** to what it saw in the Beacon/Probe Response — checked per link, for an MLO (re)association. Any difference aborts the 4-way handshake.

Stripping the override out of one frame but not another is exactly what this is designed to catch, since the two copies must match or the handshake never completes.

![How RSN overriding blocks a downgrade: the RSN Selection element and the Beacon-versus-message-3 consistency check](../../assets/img/wifi/mrsno-downgrade-check.svg)

See [4-Way Handshake](/blog/wifi-overview/#4-way-handshake) for the baseline exchange this extends.

---

### MRSNO Across Multi-Link Operation

---

This is where the "Multiple" in MRSNO earns its second meaning. An AP MLD runs one affiliated AP per link (2.4 GHz, 5 GHz, 6 GHz), each with its own Beacon and Probe Response. Those links are not required to look identical: the WPA3 specification already rules out WPA2-PSK (and open or WEP-era security) in 6 GHz, so its base RSNE can safely start at AKM 8 (SAE) with no legacy fallback, while the 2.4 GHz and 5 GHz links still need to carry the legacy RSNE for older single-link clients.

What must not drift between links is the override aimed at Wi-Fi 7/MLO clients. The spec requires: an AP MLD using RSN overriding and MLO **MUST** include the identical RSNO2E in the Beacon and Probe Response on every operating channel of its affiliated APs, and if it uses an RSNXOE, that must be identical across links too. [1]

![AP MLD advertising a consistent RSNO2E across its 2.4 GHz, 5 GHz and 6 GHz affiliated links](../../assets/img/wifi/mrsno-mlo-links.svg)

The consequence for the STA side is just as strict: a STA using RSN overriding together with MLO **MUST use the RSNO2E** when the AP advertises one, and must not fall back to RSNOE or RSNE for an MLO (re)association even if it would otherwise be eligible. [1] In other words, for an EHT/MLO association, RSNO2E is the only profile in play, consistently, on every link.

The anti-downgrade check scales the same way. In message 3 of an MLO handshake the AP sends one **RSN Override Link KDE** (OUI type `0x2D`) per affiliated link, holding the link ID followed by that link's RSNOE, RSNO2E and RSNXOE. The STA compares each one with the Beacon or Probe Response it received on that link, so stripping the override on just one band is caught as well. [7]

Two more rules fall out of the same consistency requirement:

- SAE hash-to-element (H2E) is mandatory whenever SAE is used with MLO or in the 6 GHz band.
- An AP may still advertise AKMs that are forbidden for MLO use, but a STA must never accept a forbidden AKM as part of an MLO (re)association.

---

### Deployment Modes You'll Actually See

---

Network admins generally land on one of three WPA3-Personal rollouts, and RSN Overriding is specifically what makes the third one viable: [5][6]

| Mode | How it looks on the air | Trade-off |
|---|---|---|
| WPA3-Personal Only | Separate SSIDs per security tier | Clean security isolation, but more SSIDs to manage and users must pick the right one |
| WPA3-Personal Transition | One SSID, every AKM (2, 8, 24...) in a single RSNE | Simple, but the exact RSNE-parsing bugs from the first section surface here |
| WPA3-Personal Compatibility Mode (RSN Overriding) | One SSID: minimal RSNE (AKM 2) + RSNOE (AKM 8) + RSNO2E (AKM 24) | Best compatibility, but only if the client actually implements RSN Overriding |

---

That last caveat is the real catch today. A WPA3- or Wi-Fi 7-capable client that has not yet implemented RSN Overriding parsing simply never sees the RSNOE/RSNO2E at all, and quietly falls back to whatever the base RSNE offers, typically WPA2-PSK. It is not a security break (the base RSNE is still a perfectly valid policy you chose), but it is a missed hardening opportunity, and it is the chicken-and-egg problem CableLabs has flagged publicly: APs are cautious about enabling Compatibility Mode until client stacks widely support it, and client vendors have limited pressure to add support until APs ship it. [3]

---

### Configuring It in hostapd and wpa_supplicant

---

hostapd implements RSN overriding with a second and third set of security parameters next to the usual ones. The normal `wpa_key_mgmt`, `rsn_pairwise` and `ieee80211w` lines build the base RSNE; the `rsn_override_*` lines build RSNOE, and the `*_2` lines build RSNO2E. This is the example from `hostapd.conf`, WPA2-Personal in the RSNE and WPA3-Personal plus Wi-Fi 7 in the overrides: [7]

```ini
# Base RSNE: what legacy WPA2 clients see
wpa=2
wpa_key_mgmt=WPA-PSK
rsn_pairwise=CCMP
ieee80211w=1                  # PMF optional, so old clients can still join

# RSNOE: WPA3-Personal for clients that support RSN overriding
rsn_override_key_mgmt=SAE
rsn_override_pairwise=GCMP-256
rsn_override_mfp=2            # PMF required

# RSNO2E: Wi-Fi 7 / MLO profile
rsn_override_key_mgmt_2=SAE-EXT-KEY
rsn_override_pairwise_2=GCMP-256
rsn_override_mfp_2=2

beacon_prot=1
sae_groups=19 20
sae_require_mfp=1
sae_pwe=2                     # allow hunting-and-pecking and H2E
#rsn_override_omit_rsnxe=1    # drop the plain RSNXE if old clients choke on it
```

On the client side, wpa_supplicant has a global (and per-network) `rsn_overriding` option: `0` disabled (the default), `1` enabled when the driver reports support, `2` forced on. The hostapd source notes the protocol was still subject to change when it was added, which is why it is off by default.

---

### The Frames, Byte by Byte

---

This section follows a real connection through the air. Unlike the other frame examples on this blog, **nothing here is constructed**. I ran hostapd and wpa_supplicant from the hostap git tree of December 2026 [8] on `mac80211_hwsim`, the kernel's simulated radios, in a Linux 7.0 virtual machine, and recorded every frame. The AP uses exactly the configuration from the previous section, on two links:

| Device | Address | Configuration |
|---|---|---|
| AP MLD | `02:00:00:00:00:00` | SSID `HomeNet`, passphrase `Wi-Fi 7 for all` |
| Link 0, 5 GHz, channel 36 | `02:00:00:4b:90:c0` | RSNE: WPA2-PSK, PMF optional |
| Link 1, 6 GHz, channel 5 | `02:00:00:6e:38:66` | RSNE: SAE, PMF required |
| Wi-Fi 7 client (MLD) | `02:00:00:00:01:00` | `key_mgmt=SAE-EXT-KEY`, `sae_groups=20`, `rsn_overriding=1` |
| Wi-Fi 6 client | `02:00:00:00:02:00` | `key_mgmt=SAE`, EHT disabled, `rsn_overriding=1` |
| WPA2 client | `02:00:00:00:03:00` | `key_mgmt=WPA-PSK`, `rsn_overriding=0` |

The 6 GHz link needs two lines that differ from the 5 GHz one: `wpa_key_mgmt=SAE` and `ieee80211w=2`. hostapd refuses to start a 6 GHz BSS with PSK in its RSNE or with PMF only optional (`hostapd_config_check_bss_6g()`). The override lines are the same on both links, which is what the specification requires.

All three clients joined the same SSID, and each got a different security profile:

| Client | Element used | AKM | Cipher | Links | PMK, KCK, KEK, MIC (bytes) |
|---|---|---|---|---|---|
| Wi-Fi 7 | RSNO2E | SAE-EXT-KEY (24), group 20 | GCMP-256 | 5 GHz + 6 GHz | 48, 24, 32, 24 |
| Wi-Fi 6 | RSNOE | SAE (8), group 19 | GCMP-256 | 5 GHz | 32, 16, 16, 16 |
| WPA2 | RSNE | PSK (2) | CCMP-128 | 5 GHz | 32, 16, 16, 16 |

![The twelve frames of the Wi-Fi 7 client's connection](../../assets/img/wifi/mrsno-capture-sequence.svg)

The viewer shows the twelve frames of the Wi-Fi 7 client, then five frames of the two other clients for comparison. Choose a frame, then a field: its bytes are marked, and the line below gives the Wireshark field name. The field names and byte offsets come from Wireshark 5.0.1's own dissection [9].

<figure class="explainer" data-explainer="packets" data-frames="mrsno"></figure>

The capture is available: [mrsno-example.pcap](/captures/mrsno-example.pcap), 30 frames. Frames 1 to 12 are the frames above. Frames 13 to 30 are the complete exchanges of the two other clients. `mac80211_hwsim` sends no acknowledgements, so there are none. The link addresses of the Wi-Fi 7 client (`ba:ca:c2:e4:83:d9` on 6 GHz, `32:12:89:21:2e:cd` on 5 GHz) are random: wpa_supplicant gives each link its own address, and only the MLD address `02:00:00:00:01:00` is stable.

---

#### Frames 1 and 2: Two Beacons, One Set of Overrides

---

The two links advertise different base RSNEs but byte-identical override elements:

| Element | Link 0 (5 GHz) | Link 1 (6 GHz) |
|---|---|---|
| RSNE | PSK, CCMP-128, capabilities `0x008c` (MFPC) | SAE, CCMP-128, capabilities `0x00cc` (MFPC, MFPR) |
| RSNXE | **absent** | `20`: SAE hash-to-element |
| RSNOE (`50-6F-9A:29`) | SAE, GCMP-256, `0x00cc` | identical |
| RSNO2E (`50-6F-9A:2A`) | SAE-EXT-KEY, GCMP-256, `0x00cc` | identical |
| RSNXOE (`50-6F-9A:2B`) | `20` | identical |
| Management MIC element | present: beacon protection | present |

The RSNO2E is 26 bytes:

```text
dd 18                vendor-specific element, 24 bytes
50 6f 9a 2a          Wi-Fi Alliance, type 0x2A: RSN Element Override 2
01 00                RSN version 1
00 0f ac 04          group cipher CCMP-128
01 00 00 0f ac 09    1 pairwise cipher: GCMP-256
01 00 00 0f ac 18    1 AKM: 24, SAE-EXT-KEY
cc 00                RSN capabilities: MFPR, MFPC, 16 PTKSA replay counters
```

Three details are worth noticing:

- **The 5 GHz link has no RSNXE at all.** Its base RSNE offers only PSK, so there is no SAE capability to announce. The H2E bit that SAE clients need is in the RSNXOE instead. An old client that chokes on the RSNXE never sees one on this link.
- **No group management cipher appears** in any of the elements. They end after the capabilities field, which means the default, BIP-CMAC-128.
- **The group cipher stays CCMP-128** in all three profiles. GCMP-256 is only the pairwise cipher, because all the clients of the BSS share the group key, including the WPA2 client.

Wireshark 5.0.1 names the four vendor elements "RSN Element Override", "RSN Element Override 2", "RSN Extension Element Override" and "RSN Selection". Wireshark 4.2, which Ubuntu 24.04 still ships, shows them as "Wi-Fi Alliance: Unknown".

---

#### Frames 3 to 6: SAE with AKM 24

---

The client chose the 6 GHz link for authentication. The two Commit frames use status code **126**, which means hash-to-element (H2E). They use **group 20** (P-384): a 48-byte scalar and a 96-byte element. Each Commit also carries two elements after the SAE fields:

| Element | Bytes | Meaning |
|---|---|---|
| AKM Suite Selector (extension 114) | `ff 05 72 00 0f ac 18` | The AKM this SAE exchange is for: 24, SAE-EXT-KEY |
| Multi-Link (extension 107) | `ff 0a 6b 00 00 07 02 00 00 00 01 00` | Basic, the sender's MLD address |

The AKM Suite Selector tells the peer which SAE key derivation to run, which matters for an AP that offers AKM 8 and AKM 24 at the same time. Each side compares the peer's selector with its own and rejects the exchange if they differ (hostapd logs `SAE: AKM suite selector mismatch`). hostapd also refuses AKM 24 without H2E. With AKM 24 and group 20, SAE derives its keys with SHA-384, and the PMK is **48 bytes** instead of 32. The Multi-Link element also appears in the two Confirm frames.

Wireshark 5.0.1 marks frames 3 to 7 as malformed ("Tag Length is longer than remaining payload"). The frames are correct: in frames 3 to 6 the Multi-Link element ends exactly at the end of the frame, and in frame 7 the elements of the per-STA profile add up exactly to its 117 bytes. The dissector misreads the Multi-Link element in SAE frames and the EHT Capabilities element inside a per-STA profile. Do not chase a "Malformed" warning in Wi-Fi 7 frames before you have counted the bytes.

---

#### Frames 7 and 8: The Multi-Link Association

---

The Association Request is where the client states its choice. Its RSNE is not a copy of any advertised element. The client builds it from the RSNO2E it selected: AKM 24, GCMP-256, capabilities `0x00cc`, PMKID count 0, group management cipher BIP-CMAC-128. At the end of the frame:

```text
dd 05 50 6f 9a 2c 02     RSN Selection element: 2 = RSNO2E
```

The Multi-Link element carries a per-STA profile for link 0 (the 5 GHz link) with the client's link address there, `32:12:89:21:2e:cd`. The profile has no RSNE, so it inherits the one in the frame: the client asks for the same AKM and cipher on both links.

The Association Response accepts both links (status 0 for the frame, status 0 in the per-STA profile of link 0). The profile of link 0 contains a **Non-Inheritance element** `ff 04 38 01 f4 00`, which lists element 244, the RSNXE. Link 0 has no RSNXE, so the client must not inherit the RSNXE of link 1 for that link. This is the multi-link version of the Beacon difference above.

---

#### Frames 9 to 12: The 4-Way Handshake Between Two MLDs

---

The EAPOL frames are sent over the 6 GHz link, but they belong to the MLDs. In message 2, A1 and A2 are link addresses, and the destination address is the AP MLD, `02:00:00:00:00:00`. The PTK is derived from the two **MLD addresses**, not from link addresses.

| Message | What matters here |
|---|---|
| M1 | PMKID KDE `a79f83bbef8c1623…`: the first 128 bits of the sum of the two SAE commit scalars modulo the group order. You can check it from frames 3 and 4 |
| M2 | SNonce `de f6 … 98 5f 50 6f 9a 00 00 29`: the last six bytes are the RSN overriding cookie. Key data, 63 bytes: the RSNE again, the RSNXE, the client's MLD address, an MLO Link KDE for link 0, and the RSN Selection KDE `dd 05 50 6f 9a 2c 02` |
| M3 | 408 bytes of key data, encrypted with the KEK (AES key wrap) |
| M4 | 12 bytes of key data: a MAC Address KDE with the client's MLD address, `dd 0a 00 0f ac 03 02 00 00 00 01 00`. The single-link clients send an empty message 4 |

The Key Descriptor Version is 0: the AKM defines the algorithms (Wireshark shows "Unknown"). For AKM 24 with a 48-byte PMK, that means a PTK derived with SHA-384, a **24-byte MIC** (HMAC-SHA-384, truncated), a 32-byte KEK and a 32-byte TK for GCMP-256.

Decrypted, message 3 contains everything the client needs to detect a downgrade on either link:

![The decrypted key data of message 3 for the three clients](../../assets/img/wifi/mrsno-m3-keydata.svg)

For each link, an **MLO Link KDE** repeats that link's RSNE (and the RSNXE of link 1, which link 0 does not have), and an **RSN Override Link KDE** (`50-6F-9A:2D`) repeats that link's RSNOE, RSNO2E and RSNXOE. The client compares each one, byte for byte, with the Beacon it received on that link. Then come the group keys, one GTK, IGTK and BIGTK per link. The whole connection, from the first Commit to message 4, took **14.2 ms**.

---

#### The Other Two Clients

---

The **Wi-Fi 6 client** (viewer frames 13 and 14, capture frames 13 to 22) does SAE with group 19 on the 5 GHz link. Its Association Request has an RSNE with AKM 8 and GCMP-256, and an RSN Selection element with value **1**, the RSNOE. It puts the cookie in its SNonce, so message 3 contains the RSNE, RSNOE, RSNO2E and RSNXOE of the link directly, without link KDEs, plus GTK, IGTK and BIGTK: 168 bytes.

The **WPA2 client** (viewer frames 15 to 17, capture frames 23 to 30) has RSN overriding switched off, as a client from before 2024 would. It does Open System authentication, sends a plain RSNE with PSK and CCMP-128, and has no RSN Selection element and no cookie. Its message 3 holds only the RSNE and the GTK: 48 bytes. **hostapd removes the override elements from message 3 for this client**, so it sees exactly what a WPA2 AP sent before RSN overriding existed. That is the compatibility promise, visible in the bytes.

---

#### Checking It Yourself

---

[mrsno-verify.py](/captures/mrsno-verify.py) reads the capture and checks all three handshakes. It needs only the `cryptography` package:

```text
Wi-Fi 7 MLO client: AKM 24, PMK 48 bytes, KCK 24, KEK 32, TK 32, MIC 24 bytes
  SNonce cookie 50 6f 9a 00 00 29: yes
  M2 MIC: valid
  M3 MIC: valid
  M4 MIC: valid
  PMKID from the two SAE commit scalars (group 20): found in M1
  M3 key data, 408 bytes wrapped, 400 bytes after AES key unwrap:
    MAC address KDE (12 bytes)
    MLO Link KDE (35 bytes)
        RSNE (22 bytes)
    RSN Override Link (66 bytes)
        RSNOE (26 bytes)
        RSNO2E (26 bytes)
        RSNXOE (7 bytes)
    ...
WPA2 client: AKM 2, PMK 32 bytes, KCK 16, KEK 16, TK 16, MIC 16 bytes
  SNonce cookie 50 6f 9a 00 00 29: no
  ...
```

The WPA2 PMK comes from the passphrase (PBKDF2-SHA1 over the SSID, 4096 rounds). The two **SAE PMKs cannot be computed from the capture**: SAE is designed so that a recording, even with the passphrase, does not give the keys. The script contains the two PMKs from wpa_supplicant's debug log (`-K`). The same is true in Wireshark: the passphrase decrypts only the WPA2 client. To decrypt the SAE clients' message 3, add each PMK as a key of type `wpa-psk` under Preferences, Protocols, IEEE 802.11. Wireshark 5.0.1 then decrypts all three, including the 48-byte PMK of SAE-EXT-KEY.

---

#### Display Filters

---

Each filter was tested on the capture with Wireshark 5.0.1:

| What | Filter | Frames |
|---|---|---|
| Beacons with an RSNO2E | `wlan.fc.type_subtype == 0x08 && wlan.tag.oui == 0x506f9a && wlan.tag.vendor.oui.type == 0x2a` | 1, 2 |
| Association Requests that used an override | `wlan.fc.type_subtype == 0x00 && wlan.tag.vendor.oui.type == 0x2c` | 7, 17 |
| Which override: 1 = RSNOE, 2 = RSNO2E | `wlan.wfa_rsn_selection.variant == 2` | 7, 10 |
| SAE with hash-to-element | `wlan.fixed.auth.alg == 3 && wlan.fixed.status_code == 126` | 3, 4, 13, 14 |
| SAE Commits with an AKM Suite Selector | `wlan.ext_tag.number == 114` | 3, 4 |
| Message 2 with the RSN overriding cookie | `wlan_rsna_eapol.keydes.nonce[26:6] == 50:6f:9a:00:00:29` | 10, 20 |
| All 4-way handshakes | `eapol` | 9 to 12, 19 to 22, 27 to 30 |

The cookie filter is the quickest test of a client: if message 2 does not match it, the client did not use RSN overriding, whatever the Beacon offered.

---

### Troubleshooting

---

| Symptom | Likely cause |
|---|---|
| Wi-Fi 7 client connects with WPA2-PSK and no MLO | The client does not implement RSN overriding (or has it disabled), so it never saw RSNOE/RSNO2E |
| MLO client joins on one link only | RSNO2E is missing or differs on some affiliated APs, or RSNO2E is advertised without an RSNXOE |
| Handshake fails at message 3 | The RSNE/override elements in message 3 differ from the Beacon, often after a configuration reload on one link |
| Handshake fails at message 2 | The RSN Selection in message 2 differs from the Association Request, or the SNonce cookie and RSN Selection KDE are not sent together |
| Old client fails even with a minimal RSNE | The client chokes on the plain RSNXE: try `rsn_override_omit_rsnxe=1` |
| MLO client times out after a successful Association Response, then joins on one link with Open System authentication | The client rejected a partner link's profile. The Linux kernel logs it, for example `[link 0] VHT capabilities mismatch`, which I hit with a 2.4 GHz link. The client then retries with fewer links, using its cached PMK |
| Wireshark marks SAE or Association frames of an MLD as malformed | Count the bytes first: Wireshark 5.0.1 misreads the Multi-Link element in SAE frames and EHT Capabilities in per-STA profiles |

---

### Summary

---

1. Wi-Fi 7 needs SAE-EXT-KEY, GCMP-256 and required PMF, but putting them into one RSNE with WPA2 options breaks deployed clients.
2. RSN overriding keeps the RSNE small and puts the stronger profiles into RSNOE and RSNO2E, which legacy clients skip as unknown vendor elements.
3. A client picks exactly one element that matches its profile, sends a normal RSNE with that choice, and names the source in the RSN Selection element.
4. The SNonce cookie, the RSN Selection check in message 2 and the byte-for-byte check of message 3 stop an attacker from stripping the override elements.
5. For MLO, RSNO2E (with RSNXOE) is the only profile, it must be identical on every link, and message 3 carries it per link so each one is checked.
6. The benefit only appears when clients implement it, so check captures for the RSN Selection element and the SNonce cookie before assuming Wi-Fi 7 security is in use.
7. In a real capture, one AP MLD served three profiles on one SSID: SAE-EXT-KEY with GCMP-256 on two links, SAE on one link and WPA2-PSK. Only the clients that set the cookie received the override elements in message 3, once per link for the MLO client.

---

### References

---

[1] Wi-Fi Alliance, "Technical Note: Achieving secure network connectivity for all devices," v1.0, February 25, 2025. https://www.wi-fi.org/system/files/Wi-Fi%20Alliance%20Technical%20Note%20-%20Achieving%20secure%20network%20connectivity%20for%20all%20devices%20v1.0.pdf \
[2] Wi-Fi Alliance, WPA3 Specification. https://www.wi-fi.org/file/wpa3-specification \
[3] CableLabs, "Wi-Fi 7 and WPA3 Security Compatibility: A Call to Action for Device Manufacturers." https://www.cablelabs.com/blog/wi-fi-7-wpa3-security-compatibility-device-manufacturers \
[4] IEEE P802.11-REVme/D7.0, August 2024. https://ieeexplore.ieee.org/document/10638490 \
[5] mrncciew, "WPA3-Personal Deployment Options." https://mrncciew.com/2025/10/20/wpa3-personal-deployment-options/ \
[6] Intuitibits, "Balancing Security and Compatibility with RSN Override." https://www.intuitibits.com/2025/07/01/balancing-security-and-compatibility-with-rsn-override/ \
[7] hostapd / wpa_supplicant source (snapshot 2025-03-10): `src/common/ieee802_11_defs.h`, `src/common/wpa_common.c` (`rsn_set_snonce_cookie`), `src/ap/wpa_auth.c`, `wpa_supplicant/bss.c` (`wpa_bss_get_rsne`), `hostapd/hostapd.conf`. https://w1.fi/cgit/hostap/ \
[8] hostap git, commit 2d520a381 (22 December 2026), used for the capture: `src/ap/ap_config.c` (`hostapd_config_check_bss_6g`), `src/common/sae.c` (AKM Suite Selector checks), `tests/hwsim/test_rsn_override.py`. https://w1.fi/cgit/hostap/ \
[9] Wireshark 5.0.1, IEEE 802.11 and EAPOL dissectors. https://www.wireshark.org
