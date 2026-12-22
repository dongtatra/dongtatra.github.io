---
title: 'EasyMesh System'
description: 'How Wi-Fi EasyMesh builds on IEEE 1905.1: autoconfiguration, topology, link metrics, channel selection, steering, backhaul, traffic separation and QoS, with a captured agent onboarding decoded CMDU by CMDU and the WSC M2 decrypted and verified'
pubDate: 'September 12 2023'
updatedDate: 'December 22 2026'
heroImage: '../../assets/hero/easymesh.jpg'
category: 'Wi-Fi Mesh'
---

### Overview

---

WiFi Mesh network (wireless mesh network), also known as “multi-hop” network, is a new wireless networking solution developed based on WiFi technology. Unlike traditional WiFi network, WiFi Mesh network is a network technology based on multi-hop routing and peer-to-peer network, which is a new network structure. In the traditional wireless network, WiFi technology constitutes the internal network. The terminal joins the network through WiFi. The connection port on the device is Ethernet or optical port. In the network deployment, once the wired distance is determined, the location of the device WiFi will also be fixed. If you want to change the location of WiFi, you need to adjust the corresponding wired network, which is more difficult to operate and consumes a lot of time and wiring costs. Therefore, the traditional WiFi construction method has the shortcomings of high cost, poor flexibility, complex operation, etc. It is not suitable for building online services in scenarios such as high wireless quality and aesthetics, less maintenance investment and weak wired network. Mesh network only needs to install corresponding subnodes, no need to change the wired network, and it is very convenient and fast to set up a network [1].

---

### Benefits

---

Wi-Fi EasyMesh brings these capabilities to home and small office Wi-Fi networks.

1. Increased network capacity: Supports more simultaneous services and higher realized throughput when operating in Wi-Fi 6 and Wi-Fi 6E
2. Flexible design: Allows for best placement of multiple APs providing extended coverage
3. Easy setup: Delivers seamless, secure device onboarding and configuration using QR codes through Wi-Fi Easy Connect technology
4. Network intelligence: Advanced diagnostics for Wi-Fi 6 capabilities through Wi-Fi Data Elements facilitate service provider support and responds to network conditions to maximize performance
5. Effective service prioritization and Quality of Service (QoS) support: Capability to prioritize low latency applications when needed and guides devices to roam to the best connection and avoid interference
6. Scalability: Enables addition of Wi-Fi EasyMesh APs from multiple vendors

---

### Protocol

---

#### P1905.1 AL MAC Address

---

- A P1905.1 Abstraction Layer within a P1905.1 Device uses a MAC Address for identification.
- The P1905.1 AL MAC Address is locally administered.
- The P1905.1 AL MAC Address may be used as a source and destination address for data and P1905.1 control packets destined for the device.
- Each P1905.1 AL shall use a MAC Address that is not used by any other P1905.1 AL in the P1905.1 Network to which it connects.

---

#### Protocols for IEEE 802.11 access point autoconfiguration with IEEE Std 1905.1

---

AP autoconfiguration uses CMDUs to carry IEEE 802.11 parameters from a **Registrar** to an **Enrollee**: the device with an unconfigured AP interface. It sets the initial configuration or updates an existing one, so that several APs end up in one extended service set with the same SSID and credentials. In EasyMesh the Multi-AP Controller is the Registrar and each Multi-AP Agent is an Enrollee. A 1905.1 network has one Registrar per frequency band; in EasyMesh, the Controller is the Registrar for all bands.

After successful authentication of the 1905.1 interface, the AP-autoconfiguration process will be triggered. The AP automatic configuration process is divided into the following two stages:

1. Registrar discovery phase: to obtain information about registrars available on the 1905.1 network

2. IEEE 802.11 parameter configuration phase: the Enrollee and the Registrar exchange the WSC messages M1 and M2 (defined by Wi-Fi Simple Configuration), each carried in a WSC TLV inside a 1905.1 CMDU.

After receiving M1, the Registrar sends M2, whose Encrypted Settings carry the SSID, the authentication and encryption types and the network key, encrypted with a key derived from a Diffie-Hellman exchange between M1 and M2. The exchange runs per radio and applies to every unconfigured IEEE 802.11 AP interface. The section [IEEE 1905.1 Messages on the Wire](#ieee-19051-messages-on-the-wire) shows a captured exchange and its decryption.

---

#### Registrar discovery phase

---

If the 1905.1 device contains an unconfigured IEEE 802.11 AP interface, the Registrar discovery phase should begin after the 1905.1 interface is authenticated. The Enrollee sends an AP-Autoconfiguration Search message to find a Registrar. The search is a relayed multicast that carries the SearchedRole TLV (Registrar) and the AutoconfigFreqBand TLV, the band to configure; an EasyMesh Agent adds the SupportedService, SearchedService and Multi-AP Profile TLVs. A Registrar for that band answers with a unicast AP-Autoconfiguration Response carrying the SupportedRole and SupportedFreqBand TLVs.


![Alt text](../../assets/technology/easymesh/discovery-phase.png)

---

#### IEEE 802.11 parameter configuration phase

---

The IEEE 802.11 parameter configuration starts after the AP-Autoconfiguration Response arrives. It consists of two AP-Autoconfiguration WSC messages: M1 from the Enrollee and M2 from the Registrar, with the content and format defined by Wi-Fi Simple Configuration. The IEEE 802.11 settings (ConfigData) travel in the Encrypted Settings of M2. In EasyMesh a radio can host several BSSs, so the Controller answers one M1 with one M2 per BSS, all in the same CMDU. If the configuration does not complete, the Enrollee restarts Registrar discovery.

---

### Renewing of configuration

---

The Registrar sends an AP-Autoconfiguration Renew message as a relayed multicast to tell the Enrollees it configured that the configuration has changed. It carries the AL MAC Address, SupportedRole and SupportedFreqBand TLVs. This keeps the configuration of the whole network in step over its life cycle: after a new SSID or passphrase, a reset or an upgrade. Every AP previously configured by that Registrar restarts the IEEE 802.11 parameter configuration (a new M1 and M2) when it receives the renew message; an EasyMesh Agent does it for all its radios, whatever band the message names.


![Alt text](../../assets/technology/easymesh/renew-autoconfig.png)

---

### Topology Management

---

- Topology discovery message (neighbor multicast): a 1905.1 management entity sends it on each authenticated interface when the interface becomes operational and then periodically, at least every 60 s. It carries the AL MAC address and the MAC address of the sending interface, and it is never relayed, so a device learns only its direct neighbours from it
- Topology query message (unicast): A 1905.1 management entity may send a topology query message to another 1905.1 management entity
- Topology response message (unicast): If a 1905.1 management entity receives a topology query message, then within 1 s it shall respond. The topology response message shall contain the same MID that was received in the topology query message.
- Topology notification message (relayed multicast): if a 1905.1 management entity detects that any of the information it would send in a topology response message has changed, it shall send a topology notification within 1 s. The receivers then send a topology query to learn what changed

![Alt text](../../assets/technology/easymesh/topology-management.png)

---

### Link metrics

---

The 1905.1 device provides link metric information for each authenticated 1905.1 interface by triggering the 1905.1 ALME primitive, thereby triggering the 1905.1 link metric information dissemination protocol information. 1905.1 Link metric information dissemination protocol includes a link metric query message process and a link metric response message process.

The Link metric information dissemination protocol enables a 1905.1 management entity to obtain link metric information on another 1905.1 device. A 1905.1 device receiving this message provides link metric information related to all of its interfaces to the specific 1905 neighbor device or to all of its other 1905 neighbor devices. 1905.1 Link metric information dissemination protocol includes a link metric query message process and a link metric response message process.

Link metric query messages can be sent from one 1905.1 management entity to another 1905.1 management entity, and all interfaces between all 1905 devices can send this message to each other. Link metric query messages are transmitted in CMDU unicast. If a 1905.1 managed entity receives a Link metric query message, it shall respond using the Link metric response message

![Alt text](../../assets/technology/easymesh/link-metric.png)

---

### Channel Selection

---

In a multi-AP network, uncoordinated channel choices between Agents create co-channel and adjacent-channel interference that degrades both the wireless backhaul and the fronthaul links seen by client stations. The Wi-Fi EasyMesh channel selection protocol lets the Controller collect each Agent's channel preferences and coordinate a consistent channel plan across the whole network, instead of leaving every AP to pick a channel on its own.

- Channel Preference Query (unicast): The Controller sends this to a 1905.1 management entity to request the current channel preference of each of its radios.
- Channel Preference Report (unicast): The Agent responds with a preference value (0 = not usable, up to 14 = most preferred) for every channel of every supported operating class, together with a reason code, such as a regulatory restriction, DFS/radar, or high interference, whenever a channel is restricted.
- Channel Selection Request (unicast): After aggregating the preference reports from every Agent, the Controller selects a channel plan that avoids overlap between APs and meets regulatory constraints, then instructs each Agent which channel and bandwidth its radio(s) should use.
- Channel Selection Response (unicast): The Agent accepts or declines the requested channel; a decline carries a reason code so the Controller can recompute the plan.
- CAC (Channel Availability Check): If the selected channel is a DFS channel, the Agent must first listen for radar for the regulatory-mandated interval before it may transmit on that channel.
- Operating Channel Report (unicast, acknowledged with a 1905 Ack): Once a radio is actually operating on its new channel, the Agent reports the operating channel and bandwidth back to the Controller. This same message is also sent whenever the channel changes for any other reason, such as a DFS radar event forcing a channel move.

![Alt text](../../assets/technology/easymesh/channel-selection.png)

---

### Capability Information Reporting

---

Before the Controller can make network-wide decisions, which channel plan to pick, how to steer clients, which policies to push down, it needs to know what each Agent and each of its radios is actually capable of. The AP Capability Query and Report messages let the Controller build this capability database for every Agent in the network, typically right after an Agent completes onboarding.

- AP Capability Query (unicast): The Controller sends this to a newly onboarded (or already known) Agent to request its full set of capabilities.
- AP Capability Report (unicast): The Agent responds with a CMDU carrying several TLVs, including:
  - AP Radio Basic Capabilities: per radio, the maximum number of BSS it can support and the list of supported operating classes/channels.
  - AP HT / VHT / HE Capabilities: per radio PHY capability flags such as spatial streams, channel width, and supported MCS for 802.11n/ac/ax.
  - Backhaul STA Radio Capabilities: whether a radio can also operate as a wireless backhaul station, and any restriction to a specific set of BSSIDs.
  - Channel Scan Capabilities: which bands/channels a radio can scan on request, when it may scan, and its minimum scan interval.
  - CAC Capabilities: which DFS operating classes/channels a radio supports Channel Availability Check on, which CAC methods it implements, and their durations.
  - Device Inventory: vendor, model, and serial number of the device, plus the chipset vendor for each radio.
- If a radio's capabilities materially change at runtime, for example a firmware update that adds a new PHY mode, the Agent should trigger an unsolicited AP Capability Report so the Controller's database stays current without waiting to be asked again.

![Alt text](../../assets/technology/easymesh/capability-reporting.png)

---

### Client Steering

---

Client steering is how the Controller moves an already-associated station to a better BSS, a different band, a less congested radio, or a neighboring Agent, without waiting for the client to decide to roam on its own. Because consumer devices are often slow or reluctant to roam even when a much better AP is available, EasyMesh gives the Controller an explicit, Agent-mediated way to steer the client using 802.11v BSS Transition Management (BTM).

- Unassociated STA Link Metrics Query / Response (unicast): Before steering, the Controller can ask a candidate target Agent how strongly it currently hears a given client (identified by MAC address), even though that client isn't associated to it yet. This lets the Controller confirm a target AP is actually a good choice before committing to steer.
- Client Steering Request (unicast): The Controller sends this to the Agent currently serving the client, listing one or more candidate target BSSIDs and the steering mode:
  - Steering Opportunity: the Agent sends a BTM request to the client and gives it a window of time to roam voluntarily, without forcing a disconnect.
  - Steering Mandate: the Agent must steer the client immediately, forcing it off the current BSS (via BTM Disassociation Imminent, or deauthentication as a last resort) if it doesn't comply.
- BTM Request / BTM Response (802.11v, over the air): The Agent sends the client a BSS Transition Management request naming the preferred target BSSID(s); the client's response indicates whether it accepted and which BSSID it intends to move to.
- Client Steering BTM Report (unicast): The Agent reports the client's BTM response status back to the Controller, so the Controller knows whether the steering attempt succeeded, was rejected, or timed out.
- Client Association Control Request (unicast): The Controller can use this to temporarily block a client from re-associating with the old BSSID while steering is in progress, preventing it from bouncing straight back.
- Once the client associates with the target Agent, that Agent's own Topology Notification tells the Controller the steering completed and the topology database is updated with the client's new point of attachment.

![Alt text](../../assets/technology/easymesh/client-steering.png)

---

### Backhaul Optimization

---

In a multi-hop EasyMesh network, Agents can connect to each other wirelessly instead of over Ethernet. That wireless backhaul hop sits upstream of every client behind it, so a weak or overloaded backhaul link degrades the whole branch of the mesh, not just one station. Backhaul optimization is how the Controller selects and continuously re-optimizes these wireless backhaul connections, building on the generic 1905.1 Link Metrics and Topology protocols already described above.

- Wired-first preference: During onboarding, an Agent prefers an Ethernet (wired) 1905.1 uplink whenever one is available, and only falls back to a wireless backhaul station (bSTA) link when no wired uplink exists.
- Backhaul STA Radio Capabilities, learned via Capability Information Reporting, tell the Controller which of an Agent's radios may operate as a backhaul STA, and whether that is restricted to a specific set of BSSIDs.
- Initial parent selection: An Agent with a wireless-only backhaul scans for compatible backhaul BSSs during onboarding and associates with the one offering the best signal, subject to the Controller's autoconfiguration policy.
- Ongoing monitoring: 1905.1 Link Metrics (Tx/Rx PHY rate, RSSI, packet error rate) and AP Metrics (channel utilization) continuously feed the Controller's view of every backhaul link's health.
- Backhaul Steering Request (unicast): When the Controller determines a wireless-backhaul Agent would be better served by a different upstream BSSID, because its current link is weak or congested, or a stronger/less-loaded parent has appeared, it sends this message naming the target backhaul BSSID the Agent's bSTA should move to.
- Backhaul Steering Response (unicast): The Agent reports whether the move to the new backhaul BSSID succeeded or failed.
- Loop and hop-count avoidance: Before it ever sends a Backhaul Steering Request, the Controller checks its topology database (built from Topology Discovery/Notification) to reject any re-parenting decision that would create a loop or push a branch beyond the maximum supported hop count.

![Alt text](../../assets/technology/easymesh/backhaul-optimization.png)

---

### Multi-AP Messaging

---

Every exchange described above, topology discovery, link metrics, channel selection, capability reporting, client steering, backhaul optimization, rides on the same underlying transport: the 1905.1 CMDU (Control Message Data Unit), which Wi-Fi EasyMesh (Multi-AP) extends with its own message types and TLVs rather than inventing a new wire format.

- Ethernet encapsulation: a CMDU is carried directly in an Ethernet frame using EtherType `0x893A`, addressed from one device's AL MAC address to another's, there is no IP layer involved.
- CMDU header: Message Version, a Message Type (identifying which protocol message this is, Topology Discovery, AP Capability Query, Client Steering Request, and so on), a Message ID (MID) used to correlate requests with responses and to detect duplicates, a Fragment ID, and a Flags byte carrying the Last Fragment Indicator and Relay Indicator bits.
- Fragmentation: a CMDU whose TLVs don't fit in a single Ethernet frame is split across multiple fragments sharing the same MID, reassembled by the receiving Abstraction Layer using the Fragment ID and Last Fragment Indicator.
- TLV payload: after the header, the CMDU carries a list of Type-Length-Value elements, one TLV per piece of information (an AP Radio Identifier, a Channel Preference, a Steering Policy, and so on), terminated by an End of Message TLV.
- Addressing and relay: a unicast CMDU targets a specific AL MAC address directly. A multicast CMDU is sent to the reserved address `01:80:C2:00:00:13`. If its Relay Indicator bit is set (Topology Notification, AP-Autoconfiguration Search and Renew), every 1905.1 Abstraction Layer forwards it hop by hop, which is how it reaches devices that aren't directly adjacent. Topology Discovery has the bit clear: it stays on one link, because its purpose is to find direct neighbours.
- Multi-AP Profiles: Profile-1, Profile-2, and Profile-3 define successive generations of EasyMesh capability (baseline steering and autoconfiguration; metric collection, traffic separation and Easy Connect onboarding; enhanced security and newer Wi-Fi generations). Each device announces its profile in a Multi-AP Profile TLV, carried in the AP-Autoconfiguration Search and Response and in the Topology Query and Response, so the Controller knows which message set and TLVs it may use with that specific Agent.
- Policy Config: rather than having the Controller poll for everything, a Multi-AP Policy Config Request lets it push operating policy, steering policy, metric reporting policy, channel scan reporting policy, to an Agent in one message, so the Agent knows what to report proactively instead of waiting to be asked.

![Alt text](../../assets/technology/easymesh/multiap-messaging.png)

---

#### Four-Address MAC Header

---

Multi-AP Messaging covers how Controllers and Agents talk to each other, but client traffic itself has to cross the wireless backhaul link between Agents too, and an ordinary 802.11 frame doesn't carry enough addresses to do that transparently. The number of address fields in an 802.11 MAC header depends on the frame's ToDS and FromDS bits, and EasyMesh relies specifically on the ToDS = 1, FromDS = 1 case to bridge client traffic across a wireless hop.

- ToDS = 0, FromDS = 0 (IBSS/ad-hoc): three addresses are enough, Address 1 = DA, Address 2 = SA, Address 3 = BSSID.
- ToDS = 1, FromDS = 0 (station → AP): Address 1 = BSSID (the receiver, RA), Address 2 = SA (the transmitter, TA), Address 3 = DA.
- ToDS = 0, FromDS = 1 (AP → station): Address 1 = DA (RA), Address 2 = BSSID (TA), Address 3 = SA.
- ToDS = 1, FromDS = 1 (AP → AP, i.e. wireless backhaul / WDS): a fourth address field appears. Address 1 = RA (the immediate receiving radio), Address 2 = TA (the immediate transmitting radio), Address 3 = DA (the frame's final destination), Address 4 = SA (the frame's original source), this is the four-address format EasyMesh Agents use on the wireless backhaul.
- Why a fourth address is needed at all: a three-address frame can only name the immediate wireless transmitter/receiver plus one more endpoint, which is sufficient for a single client–AP hop but not for a multi-hop mesh, where the radio sending a frame over one hop is neither the frame's true original source nor its final destination.
- What it buys the network: because SA and DA survive each wireless hop unmodified, Agents can bridge client traffic across the backhaul exactly like a wired Ethernet switch would, with no NAT or re-addressing at any hop, the whole EasyMesh network behaves as one flat L2 broadcast domain / ESS, which is also what lets the Topology and Link Metrics protocols described earlier reason about a single, consistent MAC-level view of the network.

![Alt text](../../assets/technology/easymesh/four-address-header.png)

---

### Supplemental Protocol Rules & Procedures

---

Beyond the message-specific protocols above, 1905.1/EasyMesh defines several cross-cutting rules that every device follows regardless of which message it's handling, how to avoid relay loops, how aggressively to retry, how to onboard without WSC, and how to carry data the standard doesn't define a message for.

- CMDU deduplication: because many CMDUs (Topology Notification, AP-Autoconfiguration Search and Renew, Push Button Event Notification) are sent to the 1905.1 multicast address and relayed hop-by-hop, a receiving AL tracks the (Source AL MAC, Message ID) pair of CMDUs it has already seen and silently discards any repeat, otherwise the network would loop the same packet forever.
- Relay rule: a CMDU is relayed only if its Relay Indicator flag is set; the receiving AL retransmits it unmodified out of every other 1905.1-capable interface besides the one it arrived on, and if the CMDU is also addressed to this device locally, processes it as well. Non-relayed CMDUs are consumed only by the immediate neighbor.
- Retry and timeout rules: messages that expect a reply (AP-Autoconfiguration Search/Response, Topology Query/Response, Link Metric Query/Response, and so on) carry a response-time budget, typically within 1 second, and a bounded retry count, so a sender gives up and reports a failure instead of retrying indefinitely.
- Push Button Configuration: as an alternative to the registrar/WSC flow described earlier, pressing a physical (or virtual) push button on any 1905.1 device makes it multicast a Push Button Event Notification CMDU, so other devices already in push-button mode join the same onboarding session within a bounded "push button walk time" window, this limits the chance an unrelated device joins during the overlap.
- Vendor Specific TLV passthrough: a device that doesn't recognize a TLV, including a Vendor Specific TLV carrying another vendor's proprietary data, ignores that TLV and continues processing the rest of the CMDU rather than discarding the whole message, which is what lets vendor extensions coexist with standard interop.
- Generic Phy support: interfaces that are neither 802.11 nor Ethernet (MoCA, G.hn, powerline) are advertised with a Generic Phy TLV identifying the medium by OUI and variant, so the Controller can still include that link in its topology and link-metric view even though the medium has no 1905.1-specific protocol of its own.
- Higher Layer Data message: lets two devices from the same vendor exchange a proprietary higher-layer payload inside a standard CMDU, without needing a new standardized message type for every vendor-specific extension.

![Alt text](../../assets/technology/easymesh/supplemental-protocol-rules.png)

---

### Higher Layer Data Payload over 1905.1

---

1905.1 is fundamentally an L2 topology and management protocol, Topology Discovery/Query/Response tell the Controller which devices exist and how they're wired together at the MAC layer, but say nothing about how to actually reach a device over IP or what to call it in a UI. The Higher Layer Query and Higher Layer Response messages close that gap, letting one 1905.1 management entity ask another for exactly that information, carried as TLVs inside the same CMDU framework described earlier.

- Higher Layer Query (unicast): sent by one 1905.1 AL to another to request its higher-layer identification and reachability information. The query itself carries no mandatory TLVs, it simply asks for whatever the destination is willing to share.
- Higher Layer Response (unicast): the target replies with whichever of the following TLVs apply:
  - 1905 Profile Version TLV: which version of the 1905.1 profile/standard the device implements, so the querying AL knows what message set and TLVs to expect from it.
  - Device Identification TLV: the device's friendly name, manufacturer name, and model name, suitable for displaying in a management UI without a separate lookup.
  - Control URL TLV: a URL pointing at the device's own higher-layer management interface (such as a local web UI), so another device or a user can jump straight to it.
  - IPv4 TLV / IPv6 TLV: the device's active interfaces together with their current IPv4 and/or IPv6 addresses, what actually lets a higher-layer application reach the device over IP once 1905.1 topology discovery has already told it the device exists.
- Why it matters: this pair of messages is the bridge between the L2 topology the Controller already has from Topology Management and the L3+ information a management application actually needs, without requiring every device to also run a separate discovery protocol such as mDNS or UPnP on top of 1905.1.
- Transport: like every other 1905.1 message, Higher Layer Query/Response is carried as an ordinary CMDU, Ethernet-encapsulated with EtherType `0x893A`, addressed unicast to the target's AL MAC, and subject to the same header, TLV, and relay rules covered in Multi-AP Messaging and Supplemental Protocol Rules & Procedures.

![Alt text](../../assets/technology/easymesh/higher-layer-data.png)

---

### Multi-AP Control Messaging

---

Multi-AP Messaging described how every CMDU is framed, addressed, and relayed. On top of that shared transport, Wi-Fi EasyMesh defines its own family of control-plane message types, allocated in their own numeric range so they never collide with the base 1905.1 messages they're layered over, that the Controller uses to actively configure and monitor Agents. Several of these were already introduced alongside the feature they support; this section rounds out the picture with the ones that cut across all of them: policy push, metrics collection, and failure reporting.

- Multi-AP Policy Config Request (unicast): rather than have the Controller poll for everything, this message pushes a bundle of policy TLVs to an Agent in one shot, a Steering Policy (which clients it may steer on its own initiative, and RSSI thresholds for doing so), a Metric Reporting Policy (how often to report AP/STA metrics, and the RSSI/utilization thresholds that should trigger an unsolicited report), and a Channel Scan Reporting Policy, so the Agent knows what to report proactively instead of waiting to be asked every time.
- AP Metrics Query / Response (unicast): asks an Agent for the operating metrics of its own radios and BSSs, channel utilization, number of associated STAs, and (on Profile-2 and later) estimated spatial-stream airtime, as opposed to the Link Metrics protocol covered earlier, which describes the 1905.1 links between devices rather than a radio's own load.
- Associated STA Link Metrics Query / Response (unicast): asks an Agent for the link quality of one specific, already-associated client, Tx/Rx PHY rate, RSSI, and packet error counts, which is the fronthaul counterpart to the backhaul-focused Link Metrics protocol, and the same data the Controller leans on when deciding whether a client in Client Steering is a good or bad candidate to move.
- 1905 Ack Message (unicast, type 0x8000): the receipt for EasyMesh messages that have no response message of their own, such as Multi-AP Policy Config Request, Operating Channel Report, Client Steering Request and Client Association Control Request. It carries the Message ID of the message it acknowledges. When part of a request cannot be honored, it carries Error Code TLVs that say which part and why, such as an unknown client MAC, so the Controller gets per-item failure detail instead of a single pass/fail flag. In the capture below every Ack is empty: everything was accepted.

![Alt text](../../assets/technology/easymesh/multiap-control-messaging.png)

---

### Traffic Separation

---

A home or office Wi-Fi network increasingly carries several logically distinct SSIDs, a primary network, a guest network, an IoT network, that should never be able to reach each other, even though every Agent in the mesh shares the same physical backhaul. Traffic Separation, introduced in EasyMesh Profile-2, lets the Controller enforce that isolation consistently across the whole network using ordinary 802.1Q VLANs, instead of requiring a separately managed VLAN-aware switch configuration at every Agent.

- Default 802.1Q Settings: the Controller configures a Primary VLAN ID (PVID) and default 802.1p priority for each Agent's backhaul, the VLAN used for any traffic that isn't explicitly mapped elsewhere, including the 1905.1 control traffic itself.
- Traffic Separation Policy: maps each individual SSID/BSS to a specific VLAN ID, so a client that associates to, say, the guest SSID has its traffic tagged with the guest VLAN from the moment it reaches the Agent, all the way across the mesh.
- Delivered via Policy Config: both the Default 802.1Q Settings and the Traffic Separation Policy are carried as TLVs inside the same Multi-AP Policy Config Request used to push Steering and Metric Reporting policy, so an Agent learns its entire operating policy, including VLAN assignment, in one message.
- Wired backhaul: an Agent's Ethernet backhaul port operates as an 802.1Q trunk carrying every VLAN in use across the mesh, tagging and untagging frames exactly as a managed switch would.
- Wireless backhaul: 802.11 frames have no native VLAN tag field, so instead of tagging the 802.11 header itself, the VLAN ID travels inside the bridged Ethernet frame carried in the four-address frame's body described earlier, which is what lets a tagged frame survive a wireless backhaul hop unmodified, just as it would cross a wired trunk link.
- Fronthaul enforcement: each radio/BSS only ever emits and accepts traffic for the VLAN its SSID is mapped to, so a device on one SSID never sees broadcast or multicast traffic from another, even though every AP in the building might be transmitting all the SSIDs.
- Net effect: the whole EasyMesh network behaves like a single switch with multiple VLAN-isolated ports distributed across every Agent, kept in sync by the Controller the same way it keeps channel plans and steering policy in sync.

![Alt text](../../assets/technology/easymesh/traffic-separation.png)

---

### Service Prioritization

---

Even with a well-chosen channel plan and healthy backhaul links, a mesh network still has to decide which packets get to use the radio first when there's contention, a video call and a large file transfer competing for the same airtime shouldn't be treated equally. Service Prioritization is how EasyMesh keeps that decision consistent across every hop a packet takes through the mesh, rather than leaving it to whatever each Agent's driver happens to do by default.

- WMM Access Categories: every 802.11 frame is queued into one of four Access Categories, Voice (AC_VO), Video (AC_VI), Best Effort (AC_BE), or Background (AC_BK), each with its own contention parameters, so higher-priority categories get more frequent and more reliable access to the medium under contention.
- DSCP-to-UP mapping: traffic usually already arrives marked with a DSCP value from the application or an upstream gateway; each Agent maps that DSCP value to an 802.11 User Priority (UP) and from there to a WMM Access Category, so classification an application already expressed in its IP headers carries through to the wireless hop.
- Service Prioritization policy: the Controller pushes a prioritization policy to Agents so a given flow is classified and queued the same way at every Agent in the mesh, not just the first one a client associates with, without it, a flow correctly prioritized at the ingress Agent could lose that treatment crossing a wireless backhaul hop to another Agent.
- Backhaul-aware prioritization: because a wireless backhaul hop shares airtime with every fronthaul client on that radio, an Agent applies the same Access Category treatment to backhaul-relayed traffic that it would have applied directly, so a latency-sensitive flow doesn't degrade just because it was forwarded through an extra hop.
- Composition with Traffic Separation: VLANs and Access Categories solve different problems and compose cleanly, a VLAN tag decides which broadcast domain a frame belongs to, while its Access Category decides how urgently it gets transmitted. The same frame carries both as it crosses the mesh.
- Why it needs to be network-wide: a channel or Agent that silently ignores DSCP/UP markings becomes a weak link, a voice call can sound fine for most of its path and still break up the moment it crosses that one Agent, which is exactly the inconsistency a network-wide Service Prioritization policy is meant to prevent.

![Alt text](../../assets/technology/easymesh/service-prioritization.png)

---

### IEEE 1905.1 Messages on the Wire

---

Everything above is carried in IEEE 1905.1 CMDUs. This section follows one Agent joining a Controller, CMDU by CMDU. **Nothing here is constructed.** I built prplMesh [6] from its master branch of December 2026 (commit `27288f3`) and ran it in two containers:

- **gateway**: a Controller and its own Agent;
- **repeater**: an Agent only.

The two are joined by Ethernet through a Linux bridge, which makes a wired backhaul. prplMesh's dummy wireless layer stands in for the radios, so no 802.11 frame is sent. Every CMDU, though, is built by the real 1905.1 transport, Controller and Agent. I recorded the repeater's Ethernet port with `tcpdump` and decoded the result with Wireshark 5.0.1 [7]. Wireshark marks none of the 56 CMDUs as malformed.

| Device | AL MAC | Radios |
|---|---|---|
| Controller (gateway) | `02:00:00:00:01:00` | Its own Agent too, not visible on the wire |
| Agent (repeater) | `02:00:00:00:02:00` | 5 GHz, radio ID `62:4c:28:47:9a:34`, and 2.4 GHz, radio ID `22:49:34:ea:6e:07` |

Before the Agent started, I gave the Controller three BSSs for it through the Wi-Fi Alliance test interface (CAPI), the same way prplMesh's certification tests do. Each `bss_info` line gives the Agent's AL MAC, the operating classes, the SSID, the authentication type, the encryption type, the key, and then the backhaul and fronthaul flags:

```text
DEV_SET_CONFIG,
 bss_info1,02:00:00:00:02:00 11x MeshLab    0x0060 0x0008 correct-horse-battery 0 1,
 bss_info2,02:00:00:00:02:00 11x MeshLab-bh 0x0040 0x0008 backhaul-secret-7f3a  1 0,
 bss_info3,02:00:00:00:02:00 8x  MeshLab    0x0060 0x0008 correct-horse-battery 0 1
```

| BSS | Band | Role | Authentication (WSC) |
|---|---|---|---|
| `MeshLab` | 5 GHz and 2.4 GHz | Fronthaul, for client devices | `0x0060`: WPA2-PSK + SAE, the WPA3 transition mode |
| `MeshLab-bh` | 5 GHz | Backhaul, for other Agents' backhaul STAs | `0x0040`: SAE only |

I changed prplMesh in two places, both outside the protocol:

- **A link fix.** gcc 7 in the project's build image needs out-of-line definitions for four `static constexpr` members of the Agent.
- **A key log.** The Controller writes its WSC session keys to a file, as `SSLKEYLOGFILE` does for TLS. Without it, the encrypted part of M2 could not be checked; with it, it is decrypted and verified [below](#checking-the-m2-yourself).

The AL MACs are fixed (`02:00:00:00:0X:00`) so that the frames are easy to read. prplMesh normally uses the bridge's MAC address.

![The captured onboarding: discovery, topology, WSC and operation](../../assets/img/wifi/easymesh-1905-sequence.svg)

The viewer shows 23 of the 56 CMDUs, numbered as in the capture. Choose a frame, then a field: its bytes are marked, and the line below gives the Wireshark field name. The field names and byte offsets come from Wireshark's own dissection.

<figure class="explainer" data-explainer="packets" data-frames="easymesh"></figure>

The capture is available: [easymesh-onboarding.pcap](/captures/easymesh-onboarding.pcap), 56 CMDUs in 35 seconds. Frame 1 is from before the Agent started.

---

#### The CMDU Format

---

A CMDU sits directly in an Ethernet frame with EtherType `0x893A`; there is no IP [3]. Frame 7, the Agent's first Topology Discovery, is the smallest complete example:

![Byte map of a Topology Discovery CMDU and of the fragmented WSC CMDU](../../assets/img/wifi/easymesh-cmdu-layout.svg)

```text
01 80 c2 00 00 13  02 00 00 00 02 00  89 3a     Ethernet: to the 1905 multicast address, from the AL MAC
00 00 00 00 00 0a 00 80                        CMDU: version 0, reserved, type 0x0000, MID 0x000a, fragment 0, flags 0x80
01 00 06 02 00 00 00 02 00                     TLV 0x01 AL MAC Address, length 6
02 00 06 d6 a7 35 b7 3e 40                     TLV 0x02 MAC Address: the interface it was sent on
00 00 00                                       TLV 0x00 End of Message
```

| Field | Size | Notes |
|---|---|---|
| Message Version | 1 | `0x00` in every frame |
| Reserved | 1 | |
| Message Type | 2 | 1905.1 defines `0x0000` (Topology Discovery) to `0x0012`; EasyMesh types start at `0x8000` |
| Message ID (MID) | 2 | A counter per sender. A response reuses the MID of its request, and a 1905 Ack reuses the MID of what it acknowledges |
| Fragment ID | 1 | 0, 1, ... for the fragments of one CMDU |
| Flags | 1 | `0x80` last fragment, `0x40` relay indicator |
| TLVs | | Type (1 byte), length (2 bytes, big-endian), value; the last TLV is End of Message (`00 00 00`) |

Some things to notice:

- **Source address.** prplMesh sends every CMDU with the AL MAC as the Ethernet source, even though the AL MAC belongs to no interface. The sending interface appears only in the MAC Address TLV.
- **Frame size.** The Topology Discovery above is 43 bytes, and a 1905 Ack only 25. Ethernet's minimum is 60 bytes plus the FCS, so a real NIC pads them. The capture was taken on a virtual interface, which does not pad.
- **Relaying.** The Search (frames 2 and 3) and the Topology Notification (frames 1, 8, 46, 53) carry flags `0xC0`: last fragment and relayed. The Topology Discovery carries `0x80`: neighbour multicast only. That matches the rules in [Multi-AP Messaging](#multi-ap-messaging).
- **A unicast copy.** prplMesh sends each Topology Notification twice: once as relayed multicast, and once as unicast to the Controller (frames 8 and 9, or 46 and 47).

---

#### Frames 2 to 6: Registrar Discovery

---

The Agent has two unconfigured radios, so it sends two AP-Autoconfiguration Searches 1 ms apart, MID `0x0001` for 5 GHz and `0x0002` for 2.4 GHz:

| TLV | Type | Value in frame 2 |
|---|---|---|
| AL MAC Address | `0x01` | `02:00:00:00:02:00` |
| SearchedRole | `0x0D` | `0x00`: Registrar |
| AutoconfigFreqBand | `0x0E` | `0x01`: 5 GHz (frame 3: `0x00`, 2.4 GHz) |
| SupportedService | `0x80` | `0x01`: Multi-AP Agent |
| SearchedService | `0x81` | `0x00`: Multi-AP Controller |
| Vendor Specific | `0x0B` | prplMesh's own data, OUI `47:03:00` |
| Multi-AP Profile | `0xB3` | `0x02`: Profile-2 |

Each search is answered 16 ms later by a unicast AP-Autoconfiguration Response with SupportedRole (Registrar), SupportedFreqBand (the same band), SupportedService (Controller), Multi-AP Profile, Profile-2 AP Capability and Controller Capability. The last of these has its Early AP Capability flag set, so the Agent sends an Early AP Capability Report (`0x8043`, frame 6) at once. Without being asked, it describes both radios: operating classes, HT, VHT, HE and Wi-Fi 6 capabilities, and Profile-2 limits.

Two details in the Response:

- **Profile 1.** It announces `Multi-AP Profile 1`, although the same Controller puts Profile-2 in its Topology Query (frame 10). The source shows why: `controller.cpp` sets `MULTIAP_PROFILE_1` in the Response on purpose. Do not judge a Controller's profile from the Response alone.
- **The OUI.** The Vendor Specific TLV's OUI is `47:03:00`. prplMesh began as Intel's code, and Intel's OUI is 00-03-47; the constant `OUI_INTEL: 0x470300` puts the bytes on the wire in reverse order. Other vendors' Controllers skip this TLV, as they should skip any Vendor Specific TLV.

---

#### Frames 7 to 16: Topology and Link Metrics

---

The Agent's Topology Discovery (frame 7) lets the Controller see it. The Controller announces the change with a Topology Notification (frames 8 and 9), then asks:

| Frames | Request, then response | What it shows |
|---|---|---|
| 10, 12 | Topology Query, then Topology Response, MID `0x003b` for both | Device Information (every local interface with its media type), Device Bridging Capability, Supported Service, AP Operational BSS, two Backhaul STA Radio Capabilities, Multi-AP Profile |
| 11, 13 | Higher Layer Query, then Higher Layer Response | 1905 Profile Version, Device Identification (manufacturer `prplMesh`), IPv4, IPv6 |
| 14, 16 | Link Metric Query (all neighbours, Tx and Rx), then Link Metric Response | Nothing: End of Message only |

The empty Link Metric Response is explained by the first Topology Response. It lists the Controller under **Non-1905 Neighbor Devices**. The Controller's previous Topology Discovery was sent before the Agent started, and they come at most every 60 s. So the Agent has no 1905 neighbour, and therefore no link to measure. The Controller's next Topology Discovery is frame 52, at 35 s. From then on, the Topology Response (frame 56) lists the Controller under **1905 Neighbor Device**, with the flag "at least one IEEE 802.1 bridge exists between this device and the neighbor". That flag is correct: the containers are joined by a Linux bridge. A link metric query in the first minute after a device joins can come back empty, and that is not a fault.

The 802.11 interfaces in the Device Information TLV carry 10 bytes of media-specific information: BSSID, role, channel width, centre frequency index 1 and centre frequency index 2. For the 5 GHz radio they read `00 02 95 00`: an AP, 80 MHz, then **149** (`0x95`). But the Operating Channel Report (frame 23) puts the radio at channel 155 of operating class 128, and 155 is the centre of the 80 MHz channel. 1905.1 asks here for the centre frequency index. prplMesh writes the primary channel instead (`topology_task.cpp`, `ap_chan_index1 = radio->wifi_channel.get_channel()`). A Controller that reads this field for an 80 MHz channel gets a value off by six channels.

---

#### Frames 17 to 21: WSC M1 and M2 in 1905 CMDUs

---

The Agent sends one AP-Autoconfiguration WSC message (type `0x0009`) per radio. Each carries the radio's AP Radio Basic Capabilities TLV and a WSC TLV with M1:

| M1 attribute | Frame 17 (5 GHz) |
|---|---|
| UUID-E | `ffffffffffffffffffffffffffffffff` |
| MAC Address | `02:00:00:00:02:00`: EasyMesh requires the AL MAC here |
| Enrollee Nonce | `3b9e9969d8c64a263524332ddac36160` |
| Public Key | 192 bytes: Diffie-Hellman group 5 (1536-bit MODP) |
| Authentication Type Flags | `0x0161`: Open, WPA2-PSK, SAE (`0x0040`), SAE with AKM 24 (`0x0100`) |
| Encryption Type Flags | `0x000D`: None, TKIP, AES |
| RF Bands | `0x02`: 5 GHz (frame 18: `0x01`, 2.4 GHz) |
| Device Name, Manufacturer | `prplmesh-agent`, `prplFoundation` |

prplMesh names the two high bits `WSC_AUTH_SAE` (`0x0040`) and `WSC_AUTH_SAE_AKM24` (`0x0100`): with them an Agent says it can run WPA3-Personal BSSs, including SAE-EXT-KEY. The UUID of all `ff` (and the Controller's UUID-R of all `ee`) are prplMesh constants, not real UUIDs.

The Controller answers the 5 GHz M1 with **three** WSC TLVs [4], one for each BSS the radio must run, plus an M8 for the backhaul STA. That makes the CMDU's TLVs 1603 bytes long, more than one Ethernet frame holds. So prplMesh splits the CMDU between two TLVs:

| Frame | Fragment ID | Flags | TLVs |
|---|---|---|---|
| 19 | 0 | `0x00` | AP Radio Identifier, WSC (M2, fronthaul), WSC (M2, backhaul): 1147 bytes |
| 20 | 1 | `0x80` | WSC (M8, backhaul STA), BSS Advanced Configuration, Vendor Specific, End of Message: 456 bytes |

Both fragments carry the same CMDU header with MID `0x003f`. Only the last one has End of Message. Frame 21 is the M2 for the 2.4 GHz radio, which needs one BSS and fits in one frame.

How the keys are made [5]:

1. Each side computes the Diffie-Hellman secret from its private key and the other side's Public Key. DHKey is the SHA-256 of that secret.
2. KDK = HMAC-SHA-256 keyed with DHKey, over Enrollee Nonce ‖ Enrollee MAC ‖ Registrar Nonce.
3. A key derivation function expands KDK into AuthKey (256 bits), KeyWrapKey (128 bits) and EMSK.

The Controller uses a new key pair and a new Registrar Nonce for each M2 and for the M8, so the three WSC messages of frames 19 and 20 have three different key sets. Each message is protected twice:

- **Authenticator.** The last attribute of M2: the first 8 bytes of HMAC-SHA-256 keyed with AuthKey, over M1 ‖ M2 without the Authenticator. It proves the M2 answers this M1.
- **Encrypted Settings.** A 16-byte IV, then AES-128-CBC with KeyWrapKey. The plaintext ends with a Key Wrap Authenticator, an HMAC with AuthKey over the settings.

Decrypted, the four messages hold:

| Frames | WSC | SSID | Authentication | Encryption | Multi-AP Extension (subelement `0x06`) |
|---|---|---|---|---|---|
| 19+20 | M2 | `MeshLab` | `0x0060` | `0x0008` AES | `0x20`: Fronthaul BSS |
| 19+20 | M2 | `MeshLab-bh` | `0x0040` | `0x0008` AES | `0x40`: Backhaul BSS |
| 19+20 | M8 | `MeshLab-bh` | `0x0040` | `0x0008` AES | `0x80`: Backhaul STA |
| 21 | M2 | `MeshLab` | `0x0060` | `0x0008` AES | `0x20`: Fronthaul BSS |

Each also holds the network key and the MAC Address `02:00:00:00:02:00`. The Multi-AP Extension subelement is what makes a plain WSC M2 an EasyMesh one. It is a WFA Vendor Extension inside the encrypted settings, and it tells the Agent what the BSS is for: `0x20` fronthaul, `0x40` backhaul BSS, `0x80` backhaul STA, `0x10` tear down. In a first run, before I had configured any BSS, the Controller answered each M1 with an M2 that had an empty SSID, types `0xFFFF` and the value `0x10`. That is how a Controller tells an Agent to switch a radio's BSSs off.

---

#### Frames 22 to 45: Reports, Policy and Channel

---

Once configured, the Agent reports and the Controller sets policy:

| Frames | Message | Content |
|---|---|---|
| 22, 24 to 33, 36, 37 | Vendor Specific (`0x0004`), OUI `47:03:00` | prplMesh's own Agent-to-Controller messages; a third-party Controller ignores them |
| 23, 29 | Operating Channel Report (`0x8008`) | 5 GHz: channel 149, classes 124, 125, 126; centre 155, class 128. 2.4 GHz: channel 1, classes 81 and 83 |
| 34, 35 | 1905 Ack (`0x8000`) | MIDs `0x0014` and `0x001a`: the two reports; no TLVs |
| 38 | Multi-AP Policy Config Request (`0x8003`) | Metric Reporting Policy (AP metrics every 60 s), Unsuccessful Association Policy (at most 30 reports per minute), Steering Policy (Agent-initiated steering disallowed on both radios), QoS Management Policy |
| 43 | 1905 Ack | MID `0x0041`: the Policy Config |
| 39 | Channel Selection Request (`0x8006`) | No TLVs: no new preference, keep the current channels |
| 41, 42 | Channel Selection Response (`0x8007`), Operating Channel Report | Accept (`0x00`) for both radios, then the channels in use |
| 40, 44 | Backhaul STA Capability Query and Report | One Backhaul STA Radio Capabilities TLV per radio |

The Acks show the rule from [Multi-AP Control Messaging](#multi-ap-control-messaging): messages without a response of their own are acknowledged, with the same MID. The Controller's Ack (frame 34) follows the Operating Channel Report (frame 23) by 7 ms. Without the Ack, the Agent may retransmit.

The configuration is visible two frames later. The Topology Response before the M2 (frame 12) lists 18 bytes of AP Operational BSS. The one after it (frame 49) lists 63 bytes: one BSS on 2.4 GHz and two on 5 GHz.

---

#### Checking the M2 Yourself

---

[easymesh-verify-wsc.py](/captures/easymesh-verify-wsc.py) reads the capture and the key log [easymesh-wsc-keys.txt](/captures/easymesh-wsc-keys.txt). It reassembles fragmented CMDUs, finds each M2's M1 by its Enrollee Nonce, recomputes the Authenticator, decrypts the Encrypted Settings and checks the Key Wrap Authenticator. It needs only the `cryptography` package:

```text
frame 19+20: M2 answering the M1 in frame 17 (RNonce 6798ed8684a36111c7fd7b724ff5c374)
  Authenticator   wire 3fe850474102f77b  computed 3fe850474102f77b  OK
  Encrypted Settings: IV 73acc35cab461c055fcabe266d803afd, 96 bytes ciphertext, PKCS#7 padding 13 OK
    0x1045 SSID                     'MeshLab'
    0x1003 Authentication Type      0x0060
    0x100f Encryption Type          0x0008
    0x1027 Network Key              'correct-horse-battery'
    0x1020 MAC Address              020000000200
    0x1049 Vendor Extension         WFA subelement 0x00 = 20, subelement 0x06 = 20
    0x101e Key Wrap Authenticator   94aab997a1e94161
    Key Wrap Authenticator computed 94aab997a1e94161  OK
...
ALL OK
```

All four messages verify. The key log is needed because the capture alone cannot give the keys: the Diffie-Hellman private keys never leave the two devices. It is the same reason a recording of WSC on the air cannot be decrypted. In this exchange, everything that protects the credentials is the Diffie-Hellman exchange, and nothing else. EasyMesh relies on the 1905.1 link being trusted before M1 is sent: by being wired, or by 1905.1 security or a Wi-Fi backhaul association set up earlier (push button or DPP).

---

#### Display Filters

---

Each filter was tested on the capture with Wireshark 5.0.1:

| What | Filter | Frames |
|---|---|---|
| All CMDUs | `ieee1905` (or `eth.type == 0x893a`) | 1 to 56 |
| 1905 multicast | `eth.dst == 01:80:c2:00:00:13` | 1, 2, 3, 7, 8, 46, 52, 53 |
| Relayed CMDUs | `ieee1905.flags & 0x40` | 1, 2, 3, 8, 46, 53 |
| Search and Response | `ieee1905.message_type == 0x0007 \|\| ieee1905.message_type == 0x0008` | 2 to 5 |
| All WSC CMDUs | `ieee1905.message_type == 0x0009` | 17 to 21 |
| Only M2 (M8: `0x0c`) | `wps.message_type == 0x05` | 20, 21 (19 is shown reassembled in 20) |
| Fragmented CMDUs | `!(ieee1905.flags & 0x80) \|\| ieee1905.fragment_id > 0` | 19, 20 |
| EasyMesh messages | `ieee1905.message_type >= 0x8000` | 6, 15, 23, 29, 34, 35, 38 to 45 |
| 1905 Acks | `ieee1905.message_type == 0x8000` | 34, 35, 43, 45 |
| A request and its response | `ieee1905.message_id == 0x003b` | 10, 12 |

A MID filter catches the messages of both sides, because each side numbers its own messages. Add `eth.src` to tell them apart.

---

#### Troubleshooting

---

| Symptom | Likely cause |
|---|---|
| The Agent repeats the AP-Autoconfiguration Search every few seconds and gets no Response | The search never reaches the Controller. Capture on both sides. A switch or bridge may drop `01:80:C2:00:00:13`, or the Controller may have no Registrar for that band. In one of my runs, a Controller container restarted from a stopped state answered no searches; a fresh start fixed it |
| The Agent receives M2 but brings up no BSS | M2 has the Tear Down value `0x10`, or an empty SSID: the Controller has no BSS configured for this Agent's AL MAC and band |
| The Agent rejects M2 | The Authenticator does not match, for example because the M2 does not answer the latest M1. Compare the Enrollee Nonce in both |
| An M2 shows as "Fragment data" only, or as malformed | One fragment is missing. Check that the Fragment IDs are consecutive, that the last one has flag `0x80`, and that all fragments share the MID |
| A Link Metric Response has no metrics | The neighbour is not yet a 1905 neighbour: wait for the next Topology Discovery, at most 60 s |
| The same Notification appears twice | Expected with prplMesh: a relayed multicast and a unicast copy. Duplicate (AL MAC, MID) pairs must be dropped by the receiver |
| The Operating Channel Report is repeated | Look for the 1905 Ack with the same MID; without it, the Agent may retransmit |

---

### References

---

[1] https://www.cdatatec.com/wifi-mesh-easymesh-technology-and-products.html \
[2] https://www.wi-fi.org/discover-wi-fi/wi-fi-easymesh \
[3] IEEE Std 1905.1-2013, IEEE Standard for a Convergent Digital Home Network for Heterogeneous Technologies, and IEEE Std 1905.1a-2014 \
[4] Wi-Fi Alliance, Wi-Fi EasyMesh Specification \
[5] Wi-Fi Alliance, Wi-Fi Simple Configuration Technical Specification, version 2.0 \
[6] prplMesh, https://gitlab.com/prpl-foundation/prplmesh/prplMesh \
[7] Wireshark, https://www.wireshark.org