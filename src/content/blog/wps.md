---
title: 'Wi-Fi Protected Setup (WPS): How It Works and Why It Failed'
description: 'WPS explained from the inside: Enrollee and Registrar roles, the M1 to M8 exchange, push button and PIN, the Beacon element decoded, why 8 digits need only 11,000 guesses, Pixie Dust, WPA3 and 6 GHz limits, hostapd and OpenWrt configuration, troubleshooting, and what to use instead.'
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

The two sides exchange Diffie-Hellman public keys in group 5, 1536 bits. From the shared secret they derive the session keys: [1]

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

[1] hostapd and wpa_supplicant source (snapshot 2026-12-16): `src/wps/`, `src/eap_server/eap_server_wsc.c`, `src/ap/wps_hostapd.c`, `src/ap/ap_config.c`, `wpa_supplicant/wps_supplicant.c`. https://w1.fi/cgit/hostap/ \
[2] `hostapd/hostapd.conf` and `hostapd/README-WPS`, same source. https://w1.fi/cgit/hostap/plain/hostapd/README-WPS \
[3] CERT Coordination Center, VU#723755, "WiFi Protected Setup (WPS) PIN brute force vulnerability," 2011. https://www.kb.cert.org/vuls/id/723755 \
[4] CISA (US-CERT), Alert TA12-006A, "Wi-Fi Protected Setup (WPS) Vulnerable to Brute-Force Attack," 2012. https://www.cisa.gov/uscert/ncas/alerts/TA12-006A \
[5] Pixiewps project, FAQ (background on D. Bongard's 2014 finding). https://github.com/wiire-a/pixiewps/wiki/FAQ \
[6] Wi-Fi Alliance, "WPA3 and Wi-Fi Enhanced Open Deployment Guide," v1.1, 2025. https://www.wi-fi.org/system/files/WPA3%20and%20Wi-Fi%20Enhanced%20Open%20Deployment%20Guide%20v1.1.pdf \
[7] OpenWrt source, `wifi-scripts` and `hostapd` packages. https://github.com/openwrt/openwrt/tree/main/package/network \
[8] Android Developers, `WifiManager.startWps`. https://developer.android.com/reference/android/net/wifi/WifiManager \
[9] Wireshark source, `epan/dissectors/packet-wps.c`. https://github.com/wireshark/wireshark
