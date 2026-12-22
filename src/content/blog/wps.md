---
title: 'Wi-Fi Protected Setup (WPS): How It Works and Why It Failed'
description: 'WPS explained from the inside: Enrollee and Registrar roles, the M1 to M8 exchange, push button and PIN, the Beacon element decoded, a full push-button exchange decoded frame by frame with real cryptography, why 8 digits need only 11,000 guesses, Pixie Dust, WPA3 and 6 GHz limits, hostapd and OpenWrt configuration, troubleshooting, and what to use instead.'
pubDate: 'December 16 2026'
heroImage: '../../assets/hero/wps.jpg'
category: 'Wi-Fi'
---

Press a button on the router, press a button on the printer, and two minutes later the printer is online. Wi-Fi Protected Setup (WPS) has made that possible since the mid-2000s, and many of devices still depend on it. It is also the feature that security guides tell you to turn off first.

Both views are right, and the reasons are in the protocol. This post explains how WPS works message by message, what the push button really proves, why the PIN is so weak, and how to run or remove WPS on an AP. The details come from the source code of hostapd, the most widely used open-source AP implementation. For the security that takes over *after* WPS, see [WPA3](/blog/wpa3/), and for the daemon itself see [hostapd](/blog/hostapd/).

---

### What WPS Does, and What It Does Not

---

WPS is a way to **deliver a credential**: the network name (SSID), the security type, and the key. It does not encrypt your traffic and it does not replace WPA2. When WPS finishes, the client disconnects and joins again like any other client, with a normal 4-way handshake.

That gives one useful rule for debugging: **if the 4-way handshake has started, WPS is over.**

#### Three Roles

| Role | Job |
|---|---|
| **Enrollee** | Wants to receive settings |
| **Registrar** | Holds the settings and decides who receives them |
| **Access point** | Carries the messages. It usually contains a Registrar itself |

---

The part that confuses most people is that **an AP can play either role**:

![Two uses of WPS: adding a client, and managing the AP with an external Registrar](../../assets/img/wifi/wps-roles.svg)

1. **Adding a client.** The client is the Enrollee and the AP is the Registrar. This is what people mean by "using WPS".
2. **External Registrar.** A laptop or phone takes control of the AP. Here the *AP* is the Enrollee, and it proves itself with its *own* PIN, the one printed on the label.

In the second case, whoever knows the AP's PIN receives the Wi-Fi key and can change the configuration. This second use is the one that broke WPS.

---

#### The Methods

---

| Method | How the two devices are matched |
|---|---|
| **Push button (PBC)** | Press on both sides within 2 minutes |
| **PIN** | Type the PIN of one device into the other |
| **NFC** | Touch. A tag or a phone carries the password or the key itself |

---

### The Element in the Beacon

---

An AP announces WPS in its Beacons and Probe Responses, in a vendor-specific element with OUI `00:50:F2` and type 4. Inside is a list of attributes. Each has a 2-octet type, a 2-octet length and a value, all big-endian, which is unusual for 802.11.

This example is built by hand, and it shows an AP whose button has just been pressed:

```text
dd 29 00 50 f2 04            vendor element, WPS
  10 4a 00 01 10             Version = 1.0 (kept for old devices)
  10 44 00 01 02             State = 2, configured
  10 41 00 01 01             Selected Registrar = yes
  10 12 00 02 00 04          Device Password ID = 4, push button
  10 53 00 02 02 80          Selected Registrar methods = virtual push button
  10 49 00 06 00 37 2a       Vendor extension, Wi-Fi Alliance
     00 01 20                Version2 = 2.0
```

Three attributes tell you almost everything:

- **Selected Registrar** appears only while the AP is ready to accept a device. This is how a client knows whose button was pressed.
- **Device Password ID** says which method is active: 0 for PIN, 4 for push button.
- **AP Setup Locked** (`0x1057`) appears when the AP refuses external Registrars, usually after wrong PINs.

Version 2.0 is hidden in an extension because some old devices failed when they saw a version other than 1.0.

---

### The Registration Protocol: M1 to M8

---

A client that wants WPS associates without any security, with a WPS element in its Association Request. It then runs a special EAP method, EAP-WSC, over normal EAPOL frames. The AP answers it locally, with no RADIUS server involved, and the client can send nothing else.

![The eight WPS messages, with the points where each PIN half is checked](../../assets/img/wifi/wps-exchange.svg)

<figure class="explainer" data-explainer="wps"></figure>

---

#### Step 1: A Secret Channel (M1, M2)

---

The two sides exchange Diffie-Hellman public keys in group 5, 1536 bits. [10] From the shared secret they derive the session keys: [1]

$$
\text{DHKey} = \text{SHA256}(g^{AB} \bmod p)
$$

$$
\text{KDK} = \text{HMAC}_{\text{DHKey}}(N_1 \,\|\, \text{MAC}_E \,\|\, N_2)
$$

The KDK is expanded into **AuthKey**, which authenticates messages, and **KeyWrapKey**, which encrypts settings with AES-128-CBC. A passive listener learns neither.

But plain Diffie-Hellman does not say *who* is on the other side. An attacker in the middle could run one exchange with each party. The PIN exists to rule that out.

---

#### Step 2: Proving the PIN Without Sending It (M3 to M7)

---

Neither side can simply send the PIN, because the other side might be fake. So WPS splits it in two halves and reveals them step by step. Each half becomes a key:

$$
\text{PSK}_1 = \text{first 128 bits of } \text{HMAC}_{\text{AuthKey}}(\text{half}_1)
$$

The Enrollee then picks a random 128-bit secret, E-S1, and sends a **commitment** in M3:

$$
\text{E-Hash1} = \text{HMAC}_{\text{AuthKey}}(\text{E-S1} \,\|\, \text{PSK}_1 \,\|\, PK_E \,\|\, PK_R)
$$

The same is done for the second half, and the Registrar does the same in M4. Later each side opens its commitment by sending the secret, and the other checks it. The public keys are inside the hash, so a man in the middle, who must use different keys on each side, cannot forward the proof.

The design idea is reasonable: if the other side is an impostor, you reveal at most half of the PIN. As we will see, the same idea is what makes guessing cheap.

---

#### Step 3: The Credential (M8)

---

M8 carries the Credential, encrypted with KeyWrapKey: SSID, authentication type, encryption type, key, and the client's MAC address. The client answers `WSC_Done`.

Then the AP sends **EAP-Failure**. This is normal. The hostapd source says it plainly: "EAP-WSC will always result in EAP-Failure". [1] The exchange was only meant to deliver a key, not to open the port. If you see EAP-Failure right after `WSC_Done`, WPS worked.

---

#### Passphrase or Raw Key?

---

The key in the Credential can be the passphrase you typed or the 256-bit PSK computed from it, written as 64 hexadecimal digits. hostapd prefers the raw PSK when the Enrollee says it has no display, to save it the slow derivation. [1] That sounds like a detail, but it matters for WPA3 below.

hostapd can also give **every device its own key**. If `wpa_psk_file` is set, each new client receives a random PSK that is added to the file. A lost device can then be removed without changing the key for everyone. The hostapd documentation recommends this mode. [2]

---

### What the Push Button Proves

---

Push button uses the same eight messages. But the two devices share no secret, so the protocol uses a fixed password that everybody knows: `00000000`. [1]

So PBC has **encryption but no authentication**. It relies on time and place:

- The window is **120 seconds**. Any device in radio range that asks during that time can be accepted.
- If the AP sees **two different Enrollees** asking within the window, it refuses both. This is *session overlap*, error 12.
- The client makes the same check in the other direction. If it sees two unrelated APs in push-button mode, it stops.

Overlap detection catches accidents, and a careless attacker. It does not stop someone who waits for the button and is the only one heard. In a house the risk is small, since an attacker must be nearby in the right two minutes. In a shop or an apartment block with a button anyone can reach, it is a real one.

---

### The Messages, Byte by Byte

---

This section follows one push-button exchange through the air, from the Beacon to the first frame of the WPA2 handshake. A printer with a physical WPS button joins an AP that behaves like hostapd. The printer has no display, which matters for the key it will receive.

![The 23 frames of a WPS push-button exchange, with the time of each frame](../../assets/img/wifi/wps-messages.svg)

| Device | Address | Role |
|---|---|---|
| Access point | `02:00:00:00:0a:01` | Registrar, SSID `HomeNet`, WPA2-Personal |
| Printer | `02:00:00:00:0c:01` | Enrollee, physical push button, no display |

The viewer shows 23 frames in the layout of a protocol analyser. Choose a frame, then a field: its bytes are marked, and the line below gives the Wireshark field name. You can also click on a byte.

<figure class="explainer" data-explainer="packets" data-frames="wps"></figure>

You can open the same frames in Wireshark: [wps-example.pcap](/captures/wps-example.pcap).

These are **constructed examples, not a recording**. I built them from the hostapd source [1] and the Wireshark dissectors [9], and Wireshark decodes all 23 frames without a warning. Unlike the other examples on this blog, **the cryptography is real**: the Diffie-Hellman keys, the derived keys, every Authenticator, all four hashes and the AES encryption are computed exactly as hostapd computes them. You can check this yourself at the end of the section. Acknowledgements are left out, and so are the two Authentication frames before frame 22.

---

#### Frames 1 to 3: Finding a Registrar

---

The WPS element in the Beacon is 49 bytes long once the button is pressed:

| Bytes | Attribute | Meaning |
|---|---|---|
| `10 4a 00 01 10` | Version | 0x10, kept for old devices |
| `10 44 00 01 02` | WPS State | 2 = configured |
| `10 41 00 01 01` | Selected Registrar | A method is active now |
| `10 12 00 02 00 04` | Device Password ID | 4 = push button |
| `10 53 00 02 02 80` | Selected Registrar Config Methods | Virtual push button |
| `10 49 00 0e 00 37 2a` | Vendor Extension, Wi-Fi Alliance | Its subelements follow |
| `00 01 20` | Version2 | 2.0 |
| `01 06 ff ff ff ff ff ff` | **AuthorizedMACs** | Any device may enrol |

The last subelement is missing from the hand-made example near the start of this post. WPS 2.0 lets the AP list the MAC addresses it expects. For a PIN entered for a known client, that is the client's address. For the push button, hostapd writes the broadcast address, because it cannot know which device will answer. [1]

The printer's Probe Request (frame 2) says what it wants before it associates. **Request Type** is 1 (an Enrollee), **Device Password ID** is 4, and the Wi-Fi Alliance extension carries **Request to Enroll**. It also carries **UUID-E**, and this is the field that overlap detection uses. hostapd records every push-button Probe Request of the last 120 seconds and counts the distinct UUID-E values. [1] A dual-band printer that probes on both bands is still one device. Two printers are an overlap.

The Probe Response (frame 3) adds the AP's own description and two useful details:

- **Response Type 3** means "AP". A Registrar that is not an AP would send 2.
- **Config Methods `0x0000`** lists what the AP offers to an *external* Registrar. The value comes from `config_methods` minus the push-button bits, so zero here means that no PIN or label method is announced. This is a good sign on an AP you check, but not proof: the field reflects the configuration, not whether `ap_pin` is set.

---

#### Frames 4 to 7: An Open Association to a Protected Network

---

The Beacon has the Privacy bit and an RSN element for WPA2-PSK. Yet the Association Request in frame 6 has **no RSN element**. It has a 26-byte WPS element instead:

```text
dd 18 00 50 f2 04         vendor element, WPS
  10 4a 00 01 10          Version 1.0
  10 3a 00 01 01          Request Type = Enrollee, open 802.1X
  10 49 00 06 00 37 2a    Wi-Fi Alliance extension
     00 01 20             Version2 = 2.0
```

hostapd accepts this only because WPS is enabled and the element is present. It marks the station as a WPS station, ignores RSN for it, and the port stays closed: the printer can exchange EAPOL frames and nothing else. [1] The Association Response (frame 7) answers with its own WPS element, Response Type 3.

If you see a client on a WPA2 network associate without an RSN element, look for this WPS element before you suspect a bug.

---

#### Frames 8 to 10: EAP Starts

---

**There is no EAPOL-Start.** The printer announced Version2 in frame 6, so hostapd sends the EAP Identity Request at once. For a station without Version2 it waits for EAPOL-Start, because some WPS 1.0 devices did not expect the AP to speak first. [1] The diagram earlier in this post includes EAPOL-Start, which is the order you see with such devices.

The identity in frame 9 is the switch that selects WPS:

| Identity | Meaning |
|---|---|
| `WFA-SimpleConfig-Enrollee-1-0` | I want to receive settings |
| `WFA-SimpleConfig-Registrar-1-0` | I am an external Registrar and want to configure the AP |

Frame 10 then starts the method. Every WPS message has the same 10-byte header after the EAP Code, Identifier and Length:

| Bytes | Field | Meaning |
|---|---|---|
| `fe` | Type | 254 = Expanded Type |
| `00 37 2a` | Vendor-Id | Wi-Fi Alliance |
| `00 00 00 01` | Vendor-Type | 1 = SimpleConfig |
| `01` | Op-Code | 1 = WSC_Start, 4 = WSC_MSG, 5 = WSC_Done, 2 = WSC_ACK, 3 = WSC_NACK |
| `00` | Flags | No fragments, no Length field |

Two smaller details: the AP sends 802.1X version 2 and the printer answers with version 1, which is the wpa_supplicant default and causes no problem. And every EAPOL frame is a QoS Data frame with **TID 7**, the voice access category. It is not encrypted: the Protected bit is 0 in all of them.

---

#### Frames 11 and 12: M1 and M2

---

M1 is 409 bytes of attributes and M2 is 416. Most of it is the 192-byte public key and the device description. The fields that decide the outcome are few:

| Attribute | M1 (printer) | M2 (AP) |
|---|---|---|
| Nonce | Enrollee Nonce `80c268e7…` | Enrollee Nonce repeated, Registrar Nonce `55122e6c…` |
| Public Key | `774365e1…`, 192 bytes | Its own, 192 bytes |
| Authentication Type Flags | `0x0023`: Open, WPA-PSK, WPA2-PSK | The same |
| Encryption Type Flags | `0x000d`: None, TKIP, AES | The same |
| Config Methods | `0x0480`: physical button, **no display** | `0x0280` |
| Device Password ID | 4 | 4 |
| Authenticator | None, there is no key yet | `310b65790462da16` |

There is no flag for SAE. That is the WPA3 problem of this post, visible in two bytes.

After M2, both sides can compute the keys. With the values of this example:

```text
DHKey      = SHA-256(g^AB mod p)                  2f6a410ec9106258…
KDK        = HMAC_DHKey(N1 || 02:00:00:00:0c:01 || N2)   1ecc088ce15da750…
AuthKey    = first 256 bits of the KDF output     d32973f82a5ae522…
KeyWrapKey = next 128 bits                        1b569c9adcb3fc76c07b479220ff3302
```

The KDF is HMAC-SHA-256 in counter mode with the label "Wi-Fi Easy and Secure Key Derivation", run three times for 640 bits: AuthKey, KeyWrapKey and an EMSK that WPS does not use. [1]

The **Authenticator** in M2 is the first 8 bytes of HMAC-SHA-256 with AuthKey over **all of M1 followed by M2** without its last attribute. Each later message is chained to the one before in the same way, so no message can be replaced or reordered.

**Look at the times.** Frame 11 comes 124 ms after frame 10, and frame 13 comes 128 ms after frame 12. These are the 1536-bit modular exponentiations on a printer CPU. Everything after M3 takes a few milliseconds, because it is only HMAC and AES. If a slow device fails WPS, look here first. In EAP only the AP retransmits, so a repeated WSC_Start or M2 means that the AP gave up waiting for the device.

---

#### Frames 13 to 17: The Two PIN Halves

---

With the push button, the PIN is `00000000`, so both halves are `0000` and **PSK1 equals PSK2**: `84b8959c5ec6e4a5…` in both cases. That is not a mistake in the example. It is a visible sign that there is no secret.

| Frame | Message | Sends | Receiver can check |
|---|---|---|---|
| 13 | M3 | E-Hash1, E-Hash2: commitments | Nothing yet |
| 14 | M4 | R-Hash1, R-Hash2, and R-SNonce1 encrypted | Printer checks R-Hash1: **first half** |
| 15 | M5 | E-SNonce1 encrypted | AP checks E-Hash1: first half |
| 16 | M6 | R-SNonce2 encrypted | Printer checks R-Hash2: **second half** |
| 17 | M7 | E-SNonce2 encrypted | AP checks E-Hash2: second half |

In the external Registrar attack the roles are reversed: the attacker is the Registrar and the AP is the Enrollee. The AP opens its commitment in M5 only if R-Hash1 was correct. That is where the attacker learns whether the first half of the guess was right, which is the 10,000 + 1,000 problem described below.

M5, M6 and M7 are 120 bytes each. Their Encrypted Settings hold a 16-byte nonce and a 12-byte Key Wrap Authenticator. That is 32 bytes, an exact multiple of the block size, so the padding adds **a whole block of `10` bytes**. hostapd always pads, as PKCS#5 requires, and a receiver must expect it.

---

#### Frame 18: M8 and the Credential

---

![How the network key is carried in M8, from the 802.11 frame to the Credential](../../assets/img/wifi/wps-m8.svg)

On the air the frame is plain 802.11 data. All protection is in one attribute. Decrypted with KeyWrapKey, the 128 bytes are:

```text
10 0e 00 6a                      Credential, 106 bytes
   10 26 00 01 01                Network Index 1
   10 45 00 07 HomeNet           SSID
   10 03 00 02 00 20             Authentication Type: WPA2-Personal
   10 0f 00 02 00 08             Encryption Type: AES
   10 27 00 40 4224811e…fb9786b2 Network Key: 64 hex digits
   10 20 00 06 02:00:00:00:0c:01 MAC Address of the printer
10 1e 00 08 69375e39b03ef53c     Key Wrap Authenticator
06 06 06 06 06 06                padding
```

The Network Key is **not the passphrase**. It is the 256-bit PSK, PBKDF2 of the passphrase with the SSID, written as hexadecimal. The printer said in M1 that it has no display, so hostapd chose the raw key to spare it 4096 rounds of SHA-1. [1] It works for WPA2. It is exactly the case where `wps_cred_add_sae` cannot help on a WPA3 network, because SAE needs the passphrase.

---

#### Frames 19 to 21: Done, Failure, Deauthentication

---

| Frame | What | Why it is normal |
|---|---|---|
| 19 | WSC_Done, Op-Code 5 | The printer has stored the settings |
| 20 | **EAP-Failure**, Id 6 | The method was only for delivering a key, so it never succeeds |
| 21 | **Deauthentication, reason 23**, 10 ms later | hostapd disconnects every station 10 ms after an EAP-Failure, because many devices do not leave by themselves [1] |

Reason 23 means "IEEE 802.1X authentication failed". A monitoring system that counts it as an attack or a wrong password will raise an alarm for every WPS success. A wpa_supplicant client may leave first, with reason 3. Both are normal here.

---

#### Frames 22 and 23: The Real Connection

---

Frame 22 is an ordinary Association Request with the RSN element for WPA2-PSK and no WPS element. Frame 23 is message 1 of the 4-way handshake: Key Information `0x008a`, a fresh ANonce, and **no Key Data**. hostapd does not put a PMKID in message 1 for WPA2-PSK, so this frame gives a passive listener nothing to attack offline. [1]

From here on, WPS plays no role. If the 4-way handshake fails now, look at the key in M8, not at WPS.

---

#### Decrypting It Yourself

---

A real capture cannot be decrypted, because each side's Diffie-Hellman private key never leaves the device. In this example the Enrollee's key is published, so you can repeat everything: [wps-decrypt.py](/captures/wps-decrypt.py) reads the capture and needs only the `cryptography` package.

```text
$ python3 wps-decrypt.py wps-example.pcap
AuthKey     d32973f82a5ae5228092685bb82dd5285060774cd7a32e8b8fffd7784139b105
KeyWrapKey  1b569c9adcb3fc76c07b479220ff3302
M2: Authenticator OK
M3: Authenticator OK
M4: Authenticator OK
    Key Wrap Authenticator OK
    R-SNonce1: 7144f901b4540d5e1c8c7157717f2416
M5: Authenticator OK
    Key Wrap Authenticator OK
    E-SNonce1: dadafd0f29baca1987397157fa888024
M6: Authenticator OK
    Key Wrap Authenticator OK
    R-SNonce2: 1ac905613d3956170df136768e1369a6
M7: Authenticator OK
    Key Wrap Authenticator OK
    E-SNonce2: 33f83160b56637eace349407618ff78c
M8: Authenticator OK
    Key Wrap Authenticator OK
    Network Index: 01
    SSID: HomeNet
    Authentication Type: 0020
    Encryption Type: 0008
    Network Key: 4224811e62d33d37f640cf2ff120b71d7051cd27247fbb957e7c3326fb9786b2
    MAC Address: 020000000c01
PIN from E-Hash1 and E-Hash2: 00000000 (00000000 is the push-button password)
```

The last line is the Pixie Dust idea in a few lines of code. Once E-S1 and E-S2 are known, the script tries every half PIN against E-Hash1 and E-Hash2 and needs at most 11,000 HMAC operations, which take milliseconds. Here the secrets come from the decryption. In the 2014 attack they came from a predictable random number generator.

The encryption also shows the limit of the push button. A listener cannot read M8. But an attacker who answers at the right moment does not need to listen. The attacker *is* the Enrollee, and M8 is encrypted for the attacker.

---

#### Reading Order for a WPS Problem

---

1. **Beacon or Probe Response:** is Selected Registrar 1, and is Device Password ID the method you use? Is AP Setup Locked present?
2. **Probe Requests:** how many different UUID-E values with Device Password ID 4 appeared in the last 120 seconds? More than one means overlap.
3. **Association:** does the request carry a WPS element, with Version2? Without one, the AP will expect RSN.
4. **EAP start:** is the identity `WFA-SimpleConfig-Enrollee-1-0`? With a WPS 1.0 client, is there an EAPOL-Start?
5. **The last M message:** a WSC_NACK or an M2D tells you where it stopped. Read its Configuration Error.
6. **Timing:** a long gap before M1 or M3, followed by a retransmission, means a slow device.
7. **After M8:** EAP-Failure and reason 23 are success. Check that the new association has an RSN element that matches the received Authentication Type.

---

### Why the PIN Failed

---

#### 100 Million Becomes 11,000

---

A WPS PIN has 8 digits, so it looks like 100 million possibilities. Three facts reduce that:

1. The last digit is a **checksum** of the other seven, which leaves 10 million.
2. The two halves are **checked separately**. A wrong first half is refused after M4, and a wrong second half after M6.
3. So an attacker finds the first half in at most 10,000 tries, and then the second half, 3 digits plus the checksum, in at most 1,000.

![The PIN splits into 10,000 and 1,000 possibilities](../../assets/img/wifi/wps-pin.svg)

$$
10^4 + 10^3 = 11{,}000 \text{ guesses, not } 10^8
$$

Stefan Viehböck reported this in December 2011, and CERT published it as VU#723755. [3] The US government alert at the time said that tools could recover a PIN in 4 to 10 hours. [4] The attack needs nothing from the user and no client on the network. The result is the Wi-Fi key itself, however long and random it is. Changing the key does not help either, because the PIN will reveal the new one.

This is the external Registrar case, where the AP's fixed PIN is guarded by nothing but the protocol. **Adding a client with the client's own PIN is different:** that PIN should be random, is used once, and is active only for a short time.

---

#### Locking Is the Only Real Defence

---

The protocol cannot be changed, so the AP has to limit guesses. Many routers in 2011 had no limit. This is what hostapd does today when the AP PIN is wrong: [1]

| Wrong PINs in a row | Reaction |
|---|---|
| 1 and 2 | None |
| 3 to 5 | Locked for 60 seconds after each |
| 6 to 8 | 120 seconds after each |
| 9 | 240 seconds |
| 10 | Locked until a person enables the PIN again, or hostapd restarts |

---

Ten guesses against 10,000 first halves is a chance of 0.1%. That is good. But it depends on the vendor using this code, or something equally strict, and on the AP not being restarted.

---

#### Pixie Dust: When Locking Does Not Help

---

The commitments in M3 are safe only if E-S1 and E-S2 are truly random. In 2014 Dominique Bongard showed that some chipset vendors generated them with weak random number generators, so they could be predicted. [5]

Look at the E-Hash1 formula again. An attacker who acts as a Registrar knows AuthKey and both public keys. If E-S1 is also known, only the half PIN is missing, and there are just 10,000 of those. The check runs on the attacker's own computer, in seconds. **One** failed exchange is enough, so no lockout will notice.

The specification was not at fault this time. The implementation was. hostapd refuses to continue with an AP PIN if the system does not have enough randomness yet. [1] On a closed router you cannot check what the vendor did, which is the best reason to disable the AP PIN completely.

---

### WPS and WPA3

---

WPS was finished long before WPA3, and its authentication types stop at WPA2. There is **no value for SAE** in the Credential. So what happens on a newer network?

**Transition mode (WPA2 + WPA3)** works. The client receives a WPA2-Personal credential and joins with WPA2.

**WPA3-only networks** are the problem. hostapd announces SAE networks as "WPA2-PSK" in WPS, because nothing else fits. A client that believes this will try WPA2 and fail. The Wi-Fi Alliance allows a client to use the received password with SAE, but its deployment guide recommends **not enabling WPS on WPA3-only networks**. [6]

On Linux clients, `wps_cred_add_sae=1` in `wpa_supplicant.conf` adds SAE to credentials received by WPS. It has a condition: it works only if the AP sent the *passphrase*. SAE needs the password itself, and a 64-digit raw PSK cannot be turned back into it. [1] This is where the "no display" detail above can stop a small device from joining.

**6 GHz** requires WPA3, so WPA2 credentials have no use there. OpenWrt simply does not enable WPS on 6 GHz. [7]

**Phones:** Android removed WPS for clients. Since API level 28 (Android 9), the function "will immediately trigger" a failure. [8] Printers, cameras, repeaters and TV devices are what remains.

---

#### Where WPS Still Matters: Mesh

---

Pressing a button to add a mesh node is very often WPS. The new node sets a Multi-AP flag in M1, and the main AP then answers with the **backhaul** credentials, not the ones for phones. In hostapd this is `multi_ap_backhaul_ssid`, and the credential is always WPA2-PSK. [1]

The same M1 and M2 messages are used once more in [EasyMesh](/blog/easymesh-system/), where the controller sends radio settings to agents over IEEE 1905. The messages are the same, but there is no PIN and no Wi-Fi association involved. Disabling the WPS button for clients does not have to break this, but some products connect the two, so test it.

---

### Configuration

---

#### hostapd

---

A push-button setup with no AP PIN:

```ini
wps_state=2                  # 0 = off, 1 = on but not configured, 2 = configured
eap_server=1                 # EAP-WSC is answered locally
config_methods=virtual_push_button
device_name=Home AP
device_type=6-0050F204-1     # network infrastructure / AP

# ap_pin is not set, so external Registrars are refused
# wpa_psk_file=/etc/hostapd.psk      # optional: a separate key for each device
```

Avoid `wps_state=1` on a running network. "Not configured" means the first WPS client can cause the AP to create new settings.

hostapd turns WPS off by itself, with a line in the log, in three cases: the SSID is hidden, the network uses WEP, or it uses WPA/TKIP without WPA2 and AES. [1]

```bash
hostapd_cli wps_pbc                    # press the button
hostapd_cli wps_pin any 12345670 120   # accept a client's PIN for 120 seconds
hostapd_cli wps_cancel
hostapd_cli wps_get_status             # last result and reason
hostapd_cli wps_ap_pin disable         # refuse external Registrars
```

If you really need an external Registrar, use `wps_ap_pin random 300`. This makes a new PIN that expires after 5 minutes, and it is far safer than a fixed one.

On the client:

```bash
wpa_cli wps_pbc                        # push button
wpa_cli wps_pin any                    # prints a PIN to type into the AP
```

---

#### OpenWrt

---

WPS is not compiled into the `basic` builds of hostapd, so install a full `wpad` package and `hostapd-utils` first. [7]

```bash
uci set wireless.default_radio0.wps_pushbutton='1'
uci commit wireless && wifi reload
hostapd_cli -i phy0-ap0 wps_pbc        # use your own interface name
```

Leave `wps_label` and `wps_pin` unset. The second one becomes a fixed `ap_pin`, which is exactly what this post warns about.

---

### Seeing It in a Capture

---

| What | Wireshark filter |
|---|---|
| APs that offer WPS | `wps.wifi_protected_setup_state` |
| An AP waiting for a client | `wps.selected_registrar == 1` |
| Push button active | `wps.device_password_id == 4` |
| AP locked after wrong PINs | `wps.ap_setup_locked == 1` |
| M1, M2, up to M8 | `wps.message_type >= 0x04 && wps.message_type <= 0x0c` |
| Refusals (NACK) | `wps.message_type == 0x0e` |
| The reason | `wps.configuration_error != 0` |
| All EAP-WSC frames | `eap.ext.vendor_id == 0x00372a` |
| End of a successful exchange | `eap.wps.code == 0x05` |
| APs in push-button mode for any device | `wps.ext.authorizedmacs == ff:ff:ff:ff:ff:ff` |
| Disconnection after WPS | `wlan.fixed.reason_code == 23` |

The filter names come from the Wireshark source. [9] Note that the message numbers are not what you expect: M1 is 4, M2 is 5, M2D is 6, and M3 to M8 are 7 to 12.

**To check an AP you manage**, scan with `iw dev wlan0 scan` and look for a `WPS:` section. If you disabled WPS and it is still there, the setting did not work, or it applies to only one band. Many NACK messages that you did not cause mean someone is guessing the PIN.

---

### Troubleshooting

---

| Symptom or error | Likely cause |
|---|---|
| Client finds no AP | The button on the AP was not pressed, the 2 minutes are over, or the client does not support that band |
| Error 12, session overlap | Two devices asked at once. Wait 2 minutes, then press on one only |
| Error 15, setup locked | Too many wrong AP PINs |
| Error 18, password authentication failure | Wrong PIN. Check whether the AP's or the client's PIN is expected |
| AP answers with **M2D** | It is a Registrar, but has no PIN or button press for this client |
| EAP-Failure after `WSC_Done` | Normal |
| Deauthentication with reason 23 right after EAP-Failure | Normal. hostapd disconnects the client 10 ms after the end of WPS |
| Client associates without an RSN element on a WPA2 network | Normal for WPS, if the request carries a WPS element |
| M8 arrives, then the connection fails | WPA3-only network, or the client does not accept the security type. See the WPA3 section |
| WPS is missing from the Beacon | Hidden SSID, TKIP only, 6 GHz, or a build without WPS |
| Works on 2.4 GHz only | WPS is enabled for one interface, or `wps_independent=1` separates them |
| Mesh node joins the client network, not the backhaul | The Multi-AP flag or the `multi_ap_backhaul_*` settings are missing |

---

### Should You Use It?

---

1. **Home:** disable the AP PIN (also called external Registrar, router PIN or label PIN). The push button can stay if you need it and people you do not trust cannot reach it. Turn it off when you are done.
2. **Business or public place:** turn WPS off completely.
3. **WPA3-only network:** turn it off. It gives little and confuses clients.
4. **You cannot disable the PIN:** update the firmware and check again with a scan. If it is still there, replace the router.
5. **You are building a product:** never ship a fixed PIN, and never derive it from the MAC address or serial number. Generate it when needed, limit attempts, and use a real random number generator.

---

#### The Alternatives

---

| | WPS push button | WPS PIN | QR code with password | Wi-Fi Easy Connect (DPP) |
|---|---|---|---|---|
| Proves the device is the right one | No | Weakly | No | Yes, by its public key |
| Works with WPA3 | Poorly | Poorly | Yes | Yes |
| Device without a screen or camera | Yes | Yes, with a label | No | Yes, with a printed QR code |
| Support in devices | Old and simple ones | Old ones | Phones | Still limited |

**Wi-Fi Easy Connect** is the official successor. The device carries a public key in a QR code, the owner scans it, and only the device holding the private key can read the configuration. There is nothing short to guess. Its weakness is support: many devices do not have it. For phones and laptops, a normal Wi-Fi QR code is enough. For simple devices, a separate network with its own key is often the most practical answer.

---

### Summary

---

1. WPS delivers a credential and then ends. The real connection is a normal WPA2 handshake afterwards.
2. Either side can be the Enrollee. When the AP is the Enrollee, its PIN gives access to the key and the settings.
3. M1 and M2 create an encrypted channel, M3 to M7 prove the PIN in two halves, and M8 delivers the key. EAP-Failure at the end is expected.
4. The push button is encrypted but not authenticated. Its protection is the 2-minute window and your walls.
5. Checking the halves separately reduces the PIN to 11,000 guesses. Locking helps, but not against weak random numbers.
6. WPS knows nothing of WPA3, which makes it a poor fit for WPA3-only and 6 GHz networks.
7. Disable the AP PIN everywhere. Keep the button only where you need it.

---

### References

---

The message flow, limits and key formulas were read from the hostapd source, not from the Wi-Fi Alliance WPS specification or from measurements. Other implementations can differ.

[1] hostapd and wpa_supplicant source (snapshot 2026-12-16): `src/wps/`, `src/eap_server/eap_server_wsc.c`, `src/ap/wps_hostapd.c`, `src/ap/ap_config.c`, `src/ap/ieee802_11.c`, `src/ap/ieee802_1x.c`, `src/ap/sta_info.c`, `src/ap/wpa_auth.c`, `wpa_supplicant/wps_supplicant.c`. https://w1.fi/cgit/hostap/ \
[2] `hostapd/hostapd.conf` and `hostapd/README-WPS`, same source. https://w1.fi/cgit/hostap/plain/hostapd/README-WPS \
[3] CERT Coordination Center, VU#723755, "WiFi Protected Setup (WPS) PIN brute force vulnerability," 2011. https://www.kb.cert.org/vuls/id/723755 \
[4] CISA (US-CERT), Alert TA12-006A, "Wi-Fi Protected Setup (WPS) Vulnerable to Brute-Force Attack," 2012. https://www.cisa.gov/uscert/ncas/alerts/TA12-006A \
[5] Pixiewps project, FAQ (background on D. Bongard's 2014 finding). https://github.com/wiire-a/pixiewps/wiki/FAQ \
[6] Wi-Fi Alliance, "WPA3 and Wi-Fi Enhanced Open Deployment Guide," v1.1, 2025. https://www.wi-fi.org/system/files/WPA3%20and%20Wi-Fi%20Enhanced%20Open%20Deployment%20Guide%20v1.1.pdf \
[7] OpenWrt source, `wifi-scripts` and `hostapd` packages. https://github.com/openwrt/openwrt/tree/main/package/network \
[8] Android Developers, `WifiManager.startWps`. https://developer.android.com/reference/android/net/wifi/WifiManager \
[9] Wireshark source, `epan/dissectors/packet-wps.c` and `packet-eap.c`. https://github.com/wireshark/wireshark \
[10] T. Kivinen and M. Kojo, RFC 3526, "More Modular Exponential (MODP) Diffie-Hellman groups for Internet Key Exchange (IKE)," 2003 (the 1536-bit group 5 prime). https://www.rfc-editor.org/rfc/rfc3526
