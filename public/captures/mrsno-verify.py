#!/usr/bin/env python3
"""Check the three 4-way handshakes in mrsno-example.pcap and print what each message 3 carries.

Usage: python3 mrsno-verify.py mrsno-example.pcap      (needs: pip install cryptography)

The capture was made with hostapd and wpa_supplicant on mac80211_hwsim. SSID "HomeNet",
passphrase "Wi-Fi 7 for all". SAE gives each client a random PMK, which cannot be computed
from the capture; the two SAE PMKs below come from wpa_supplicant's debug log (-K).
The WPA2 PMK is computed from the passphrase.
"""
import sys, struct, hmac, hashlib
from cryptography.hazmat.primitives.keywrap import aes_key_unwrap
from cryptography.hazmat.primitives.cmac import CMAC
from cryptography.hazmat.primitives.ciphers import algorithms

PMK_WIFI7 = bytes.fromhex('151e2c5920ee1163479d57b71d30073fc19e3070d9120bec4aa2bca33ac373480539e06d10628dad798a239e37259f6a')  # SAE-EXT-KEY, group 20: 48 bytes
PMK_WIFI6 = bytes.fromhex('41994771b48a07bb02e9d2e0cef8774a2ed868309f1c225969b824c69dc8e7c6')  # SAE, group 19: 32 bytes
PMK_WPA2 = hashlib.pbkdf2_hmac('sha1', b'Wi-Fi 7 for all', b'HomeNet', 4096, 32)
R = {19: 0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551,
     20: 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFC7634D81F4372DDF581A0DB248B0A77AECEC196ACCC52973}

def frames(path):
    d = open(path, 'rb').read(); off = 24
    while off < len(d):
        cl = struct.unpack('<I', d[off+8:off+12])[0]; p = d[off+16:off+16+cl]; off += 16 + cl
        yield p[struct.unpack('<H', p[2:4])[0]:]          # drop the radiotap header

def kdf(h, key, label, ctx, bits):                      # IEEE 802.11 KDF
    out, i = b'', 1
    while len(out) * 8 < bits:
        out += hmac.new(key, struct.pack('<H', i) + label + ctx + struct.pack('<H', bits), h).digest(); i += 1
    return out[:bits // 8]

def prf_sha1(key, label, data, bits):                   # IEEE 802.11 PRF (WPA2-PSK)
    out, i = b'', 0
    while len(out) * 8 < bits:
        out += hmac.new(key, label + b'\x00' + data + bytes([i]), hashlib.sha1).digest(); i += 1
    return out[:bits // 8]

KDE = {1: 'GTK', 3: 'MAC address', 4: 'PMKID', 9: 'IGTK', 14: 'BIGTK', 16: 'MLO GTK', 17: 'MLO IGTK', 18: 'MLO BIGTK', 19: 'MLO Link'}
WFA = {0x29: 'RSNOE', 0x2a: 'RSNO2E', 0x2b: 'RSNXOE', 0x2c: 'RSN Selection', 0x2d: 'RSN Override Link'}
def show(b, ind='    '):
    i = 0
    while i + 2 <= len(b):
        t, l = b[i], b[i+1]; v = b[i+2:i+2+l]
        if t == 0xdd and l == 0: break
        if t == 48: name = 'RSNE'
        elif t == 244: name = 'RSNXE'
        elif v[:3] == bytes.fromhex('000fac'): name = KDE.get(v[3], v[3]) + ' KDE'
        elif v[:3] == bytes.fromhex('506f9a'): name = WFA.get(v[3], hex(v[3]))
        else: name = f'element {t}'
        print(f'{ind}{name} ({2 + l} bytes)')
        if t == 0xdd and v[:4] == bytes.fromhex('000fac13'): show(v[11:], ind + '    ')
        if t == 0xdd and v[:4] == bytes.fromhex('506f9a2d'): show(v[5:], ind + '    ')
        i += 2 + l

F = list(frames(sys.argv[1] if len(sys.argv) > 1 else 'mrsno-example.pcap'))
def eapol(f): return f[26 + 8:] if f[0] == 0x88 else f[24 + 8:]
clients = [  # name, SAE commit frames, EAPOL frames (0-based), STA address, AP address, AKM, PMK
    ('Wi-Fi 7 MLO client', (2, 3), (8, 9, 10, 11), '02:00:00:00:01:00', '02:00:00:00:00:00', 24, PMK_WIFI7),
    ('Wi-Fi 6 client', (12, 13), (18, 19, 20, 21), '02:00:00:00:02:00', None, 8, PMK_WIFI6),
    ('WPA2 client', None, (26, 27, 28, 29), '02:00:00:00:03:00', None, 2, PMK_WPA2)]
for name, commits, ef, spa, aa, akm, pmk in clients:
    k = [eapol(F[i]) for i in ef]
    aa = aa or F[ef[0]][10:16].hex(':')                   # single link: the AP's BSSID
    A, S = bytes.fromhex(aa.replace(':', '')), bytes.fromhex(spa.replace(':', ''))
    an, sn = k[0][17:49], k[1][17:49]
    ctx = min(A, S) + max(A, S) + min(an, sn) + max(an, sn)
    if akm == 24: h, kck, kek, tk, mic = hashlib.sha384, 24, 32, 32, 24
    elif akm == 8: h, kck, kek, tk, mic = hashlib.sha256, 16, 16, 32, 16
    else: h, kck, kek, tk, mic = hashlib.sha1, 16, 16, 16, 16
    bits = (kck + kek + tk) * 8
    ptk = prf_sha1(pmk, b'Pairwise key expansion', ctx, bits) if akm == 2 else kdf(h, pmk, b'Pairwise key expansion', ctx, bits)
    KCK, KEK = ptk[:kck], ptk[kck:kck + kek]
    print(f'{name}: AKM {akm}, PMK {len(pmk)} bytes, KCK {kck}, KEK {kek}, TK {tk}, MIC {mic} bytes')
    print('  SNonce cookie 50 6f 9a 00 00 29:', 'yes' if sn[-6:] == bytes.fromhex('506f9a000029') else 'no')
    for i, e in enumerate(k):
        if not struct.unpack('>H', e[5:7])[0] & 0x100: continue
        z = bytearray(e); z[81:81 + mic] = bytes(mic)
        if akm == 8: c = CMAC(algorithms.AES(KCK)); c.update(bytes(z)); calc = c.finalize()
        else: calc = hmac.new(KCK, bytes(z), h).digest()[:mic]
        print(f'  M{i + 1} MIC:', 'valid' if calc == e[81:81 + mic] else 'INVALID')
    if commits:
        b1, b2 = F[commits[0]][24:], F[commits[1]][24:]
        g = struct.unpack('<H', b1[6:8])[0]; L = {19: 32, 20: 48}[g]
        s = (int.from_bytes(b1[8:8 + L], 'big') + int.from_bytes(b2[8:8 + L], 'big')) % R[g]
        print(f'  PMKID from the two SAE commit scalars (group {g}):', 'found in M1' if s.to_bytes(L, 'big')[:16] in k[0] else 'NOT in M1')
    m3 = k[2]; kdl = struct.unpack('>H', m3[81 + mic:83 + mic])[0]
    plain = aes_key_unwrap(KEK, m3[83 + mic:83 + mic + kdl])
    print(f'  M3 key data, {kdl} bytes wrapped, {len(plain)} bytes after AES key unwrap:')
    show(plain)
