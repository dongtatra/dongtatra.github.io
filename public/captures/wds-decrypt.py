#!/usr/bin/env python3
"""Decrypt the 4-address (WDS) data frames of wds-example.pcap.

Usage: python3 wds-decrypt.py wds-example.pcap [decrypted.pcap]     (needs: pip install cryptography)

The capture was made with hostapd and wpa_supplicant on mac80211_hwsim: one root AP and two
downstream APs whose station interfaces run in 4-address mode. The link uses SAE, so the PMKs
cannot be computed from the capture: the two below come from wpa_supplicant's debug log (-K).

For each station the script
  * derives the PTK from the PMK and the nonces of the 4-way handshake (AKM 8: KDF-SHA-256),
  * checks the MIC of messages 2, 3 and 4 with the KCK (AES-CMAC), so a wrong PMK is caught,
  * decrypts every CCMP-protected data frame between the AP and the station, including the
    4-address ones: with To DS = From DS = 1, Address 4 is part of the CCMP AAD,
  * checks the CCMP MIC of each frame, and prints what the frame carries.
With a second argument it writes a copy of the capture with those frames decrypted
(Protected bit cleared, CCMP header and MIC removed), which Wireshark can dissect.
"""
import hashlib, hmac, struct, sys
from cryptography.hazmat.primitives.ciphers.aead import AESCCM
from cryptography.hazmat.primitives.cmac import CMAC
from cryptography.hazmat.primitives.ciphers import algorithms

AP = bytes.fromhex('020000000000')
PMK = {  # station address -> PMK from SAE (wpa_supplicant -K, "SAE: PMK - hexdump")
    bytes.fromhex('020000000100'): bytes.fromhex('799fe6ce9676ecde7b65c7d00bd55f91cc0b59dd2c429b5d5e80c5527dadbf63'),
    bytes.fromhex('020000000200'): bytes.fromhex('932ef23e0ef747e077afb16579fa62da61667865fdcd903a22926cae6ce48224'),
}
NAME = {bytes.fromhex('020000000100'): 'downstream AP 1 (Multi-AP backhaul STA)',
        bytes.fromhex('020000000200'): 'downstream AP 2 (plain STA, iw 4addr on)'}


def mac(b): return b.hex(':')


def records(path):
    d = open(path, 'rb').read()
    off, n = 24, 0
    while off < len(d):
        hdr = d[off:off + 16]
        cl = struct.unpack('<I', hdr[8:12])[0]
        n += 1
        yield n, hdr, d[off + 16:off + 16 + cl]
        off += 16 + cl


def kdf_sha256(key, label, ctx, bits):  # IEEE 802.11 KDF
    out, i = b'', 1
    while len(out) * 8 < bits:
        out += hmac.new(key, struct.pack('<H', i) + label + ctx + struct.pack('<H', bits), hashlib.sha256).digest()
        i += 1
    return out[:bits // 8]


def header(f):
    """Split an 802.11 data frame: header length, addresses, QoS Control."""
    fc1 = f[1]
    tods, fromds = fc1 & 1, fc1 >> 1 & 1
    qos = f[0] & 0x80 != 0  # QoS subtypes have bit 7 of the subtype set
    hl = 24 + (6 if tods and fromds else 0)
    qc = f[hl:hl + 2] if qos else b''
    hl += 2 if qos else 0
    if qos and fc1 & 0x80:  # +HTC
        hl += 4
    a1, a2, a3 = f[4:10], f[10:16], f[16:22]
    a4 = f[24:30] if tods and fromds else b''
    return hl, a1, a2, a3, a4, qc


def eapol_body(f):
    hl = header(f)[0]
    if f[hl:hl + 8] != bytes.fromhex('aaaa03000000888e'):
        return None
    return f[hl + 8:]


def ccmp_decrypt(tk, f):
    hl, a1, a2, a3, a4, qc = header(f)
    ccmp = f[hl:hl + 8]
    pn = bytes([ccmp[7], ccmp[6], ccmp[5], ccmp[4], ccmp[1], ccmp[0]])
    fc = bytes([f[0] & 0x8f, (f[1] & 0x47) | 0x40])  # mask subtype b4-b6, retry, pwrmgt, moredata, order; set protected
    sc = struct.pack('<H', struct.unpack('<H', f[22:24])[0] & 0x000f)
    aad = fc + a1 + a2 + a3 + sc + a4 + (bytes([qc[0] & 0x0f, 0]) if qc else b'')
    tid = qc[0] & 0x0f if qc else 0
    nonce = bytes([tid]) + a2 + pn
    plain = AESCCM(tk, tag_length=8).decrypt(nonce, f[hl + 8:], aad)
    out = bytearray(f[:hl]) + plain
    out[1] &= ~0x40 & 0xff
    return out, hl, int.from_bytes(pn, 'big')


def describe(p):
    if p[:6] != bytes.fromhex('aaaa03000000'):
        return 'not LLC/SNAP'
    et, b = struct.unpack('>H', p[6:8])[0], p[8:]
    if et == 0x0806:
        op = struct.unpack('>H', b[6:8])[0]
        spa, tpa = '.'.join(map(str, b[14:18])), '.'.join(map(str, b[24:28]))
        return f'ARP {"request: who has " + tpa + "? tell " + spa if op == 1 else "reply: " + spa + " is at " + mac(b[8:14])}'
    if et == 0x0800:
        src, dst = '.'.join(map(str, b[12:16])), '.'.join(map(str, b[16:20]))
        if b[9] == 1:
            return f'IPv4 ICMP {"echo request" if b[20] == 8 else "echo reply" if b[20] == 0 else b[20]} {src} -> {dst}'
        return f'IPv4 proto {b[9]} {src} -> {dst}'
    if et == 0x86dd:
        nh = b[6]
        t = b[40] if nh == 58 else None
        kind = {133: 'Router Solicitation', 135: 'Neighbor Solicitation', 143: 'MLDv2 Report'}.get(t, f'next header {nh}')
        if nh == 0 and b[40] == 58:
            kind = 'MLDv2 Report (hop-by-hop)'
        return f'IPv6 {kind}'
    return f'EtherType 0x{et:04x}'


recs = list(records(sys.argv[1] if len(sys.argv) > 1 else 'wds-example.pcap'))
frames = {}
for n, hdr, p in recs:
    rl = struct.unpack('<H', p[2:4])[0]
    frames[n] = (rl, p[rl:])

# 4-way handshakes
tks, ok = {}, True
for sta, pmk in PMK.items():
    keys = []
    for n, (rl, f) in frames.items():
        if f[0] & 0x0c != 0x08 or len(f) < 40:
            continue
        hl, a1, a2, a3, a4, qc = header(f)
        if {a1, a2} != {AP, sta}:
            continue
        e = eapol_body(f)
        if e is not None and e[1] == 3:
            keys.append((n, e))
    m = [e for _, e in keys[:4]]
    an, sn = m[0][17:49], m[1][17:49]
    ctx = min(AP, sta) + max(AP, sta) + min(an, sn) + max(an, sn)
    ptk = kdf_sha256(pmk, b'Pairwise key expansion', ctx, 384)
    kck, kek, tk = ptk[:16], ptk[16:32], ptk[32:48]
    tks[sta] = tk
    print(f'{NAME[sta]} {mac(sta)}: handshake in frames {", ".join(str(n) for n, _ in keys[:4])}')
    for i, e in enumerate(m[1:], 2):
        z = bytearray(e)
        z[81:97] = bytes(16)
        c = CMAC(algorithms.AES(kck))
        c.update(bytes(z))
        good = c.finalize() == e[81:97]
        ok &= good
        print(f'  M{i} MIC (AES-CMAC with the KCK): {"valid" if good else "INVALID"}')
    print(f'  TK {tk.hex()}')

# data frames
out = []
print()
print('frame  DS  RA                 TA                 DA                 SA                 PN  payload')
for n, hdr, p in recs:
    rl, f = frames[n]
    new = p
    if f[0] & 0x0c == 0x08 and f[1] & 0x40:
        hl, a1, a2, a3, a4, qc = header(f)
        sta = a1 if a2 == AP else a2
        if sta in tks:
            try:
                dec, hl, pn = ccmp_decrypt(tks[sta], f)
            except Exception:
                print(f'{n:5}  CCMP MIC FAILED')
                ok = False
                continue
            ds = f[1] & 3
            # DA and SA by DS bits (IEEE 802.11 Table 9-30)
            da, sa = {0: (a1, a2), 1: (a3, a2), 2: (a1, a3), 3: (a3, a4)}[ds]
            print(f'{n:5}  {ds:02b}  {mac(a1)}  {mac(a2)}  {mac(da)}  {mac(sa)}  {pn:2}  {describe(bytes(dec[hl:]))}')
            new = p[:rl] + bytes(dec)
            hdr = hdr[:8] + struct.pack('<II', len(new), len(new))
    out.append(hdr + new)
print('ALL OK' if ok else 'FAILED')
if len(sys.argv) > 2:
    raw = open(sys.argv[1], 'rb').read()
    open(sys.argv[2], 'wb').write(raw[:24] + b''.join(out))
    print('wrote', sys.argv[2])
