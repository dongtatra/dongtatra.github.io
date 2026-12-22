#!/usr/bin/env python3
"""Check and decrypt the WPS exchange in wps-example.pcap.

The example was built with known Diffie-Hellman private keys, so anyone can repeat the
key derivation. With the Enrollee's private key this script:
  1. derives DHKey, KDK, AuthKey and KeyWrapKey,
  2. checks the Authenticator of M2 to M8,
  3. decrypts every Encrypted Settings attribute and checks its Key Wrap Authenticator,
  4. recovers both PIN halves from E-Hash1 and E-Hash2 (only 10^4 + 10^3 tries).

Usage: python3 wps-decrypt.py wps-example.pcap
Needs the 'cryptography' package. Formulas: hostapd src/wps/wps_common.c.
"""
import hashlib, hmac, struct, sys
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes

# Private DH key of the Enrollee in the example (never publish a real one).
PRIV_E = int(
    '22694d012c1dd362cda252fc41c31fa3463925c1a58ed5dd89464ad0bdb9d56b452a2c97496ec806606ad399f3d5ff59'
    '10b6e8b6ef558665482a5e75b20e51c97d18fee169be43f01e1362c0eed558fde43c6f04aa1fb37ec5e1386b53a4afb0'
    '408b14ef11f2fe2fd562cb5d8c18fbe3bf6d0fe116b7af6781d57ae2804782fa0d034b31d4b9be0659aa13b1c5b4d5d9'
    '15fcbb061df91905518409a17daa79edab32b29910b3136590b71529d84952769c3b70ce2285329d4aabfd54ff8dacfa', 16)
P = int('FFFFFFFFFFFFFFFFC90FDAA22168C234C4C6628B80DC1CD129024E088A67CC74020BBEA63B139B22514A08798E3404DD'
        'EF9519B3CD3A431B302B0A6DF25F14374FE1356D6D51C245E485B576625E7EC6F44C42E9A637ED6B0BFF5CB6F406B7ED'
        'EE386BFB5A899FA5AE9F24117C4B1FE649286651ECE45B3DC2007CB8A163BF0598DA48361C55D39A69163FA8FD24CF5F'
        '83655D23DCA3AD961C62F356208552BB9ED529077096966D670C354E4ABC9804F1746C08CA237327FFFFFFFFFFFFFFFF', 16)
NAMES = {0x100e: 'Credential', 0x1026: 'Network Index', 0x1045: 'SSID', 0x1003: 'Authentication Type',
         0x100f: 'Encryption Type', 0x1027: 'Network Key', 0x1020: 'MAC Address', 0x101e: 'Key Wrap Authenticator',
         0x1016: 'E-SNonce1', 0x1017: 'E-SNonce2', 0x103f: 'R-SNonce1', 0x1040: 'R-SNonce2'}

def hm(key, *parts): return hmac.new(key, b''.join(parts), hashlib.sha256).digest()

def tlvs(b):
    out, i = [], 0
    while i + 4 <= len(b):
        t, n = struct.unpack('>HH', b[i:i + 4]); out.append((t, b[i + 4:i + 4 + n], i)); i += 4 + n
    return out

def wsc_messages(path):
    """Yield (transmitter, WSC message body) for each EAP-WSC WSC_MSG in a radiotap pcap."""
    data = open(path, 'rb').read(); i = 24
    while i < len(data):
        _, _, cap, _ = struct.unpack('<IIII', data[i:i + 16]); pkt = data[i + 16:i + 16 + cap]; i += 16 + cap
        rt = struct.unpack('<H', pkt[2:4])[0]; w = pkt[rt:-4]       # drop radiotap and FCS
        if w[0] & 0x0c != 0x08: continue                             # data frames only
        hdr = 26 if w[0] & 0x80 else 24
        if w[hdr + 6:hdr + 8] != b'\x88\x8e' or w[hdr + 9] != 0: continue
        eap = w[hdr + 12:]
        if len(eap) > 14 and eap[4] == 254 and eap[5:8] == b'\x00\x37\x2a' and eap[12] == 4:
            yield w[10:16], eap[14:struct.unpack('>H', eap[2:4])[0]]

msgs = list(wsc_messages(sys.argv[1] if len(sys.argv) > 1 else 'wps-example.pcap'))
attr = [dict((t, v) for t, v, _ in tlvs(m)) for _, m in msgs]
m1, m2 = attr[0], attr[1]
shared = pow(int.from_bytes(m2[0x1032], 'big'), PRIV_E, P).to_bytes(192, 'big')
assert pow(2, PRIV_E, P).to_bytes(192, 'big') == m1[0x1032], 'private key does not match M1'
dhkey = hashlib.sha256(shared).digest()
kdk = hm(dhkey, m1[0x101a], m1[0x1020], m2[0x1039])
keys = b''.join(hm(kdk, struct.pack('>I', i), b'Wi-Fi Easy and Secure Key Derivation', struct.pack('>I', 640)) for i in (1, 2, 3))
authkey, kwk = keys[:32], keys[32:48]
print('AuthKey    ', authkey.hex()); print('KeyWrapKey ', kwk.hex())

secrets = {}
for n in range(1, len(msgs)):
    body = msgs[n][1]; a = tlvs(body)[-1]
    ok = a[0] == 0x1005 and hm(authkey, msgs[n - 1][1], body[:a[2]])[:8] == a[1]
    print(f'M{n + 1}: Authenticator', 'OK' if ok else 'WRONG')
    if 0x1018 in attr[n]:
        es = attr[n][0x1018]
        dec = Cipher(algorithms.AES(kwk), modes.CBC(es[:16])).decryptor()
        plain = dec.update(es[16:]) + dec.finalize(); plain = plain[:-plain[-1]]
        kwa = tlvs(plain)[-1]
        print('    Key Wrap Authenticator', 'OK' if hm(authkey, plain[:kwa[2]])[:8] == kwa[1] else 'WRONG')
        for t, v, _ in tlvs(plain)[:-1]:
            secrets[t] = v
            inner = tlvs(v) if t == 0x100e else [(t, v, 0)]
            for t2, v2, _ in inner:
                shown = v2.decode() if t2 in (0x1045, 0x1027) else v2.hex()
                print(f'    {NAMES.get(t2, hex(t2))}: {shown}')

pk_e, pk_r = m1[0x1032], m2[0x1032]
m3 = attr[2]
half1 = next(f'{p:04d}' for p in range(10000) if hm(authkey, secrets[0x1016], hm(authkey, f'{p:04d}'.encode())[:16], pk_e, pk_r) == m3[0x1014])
def checksum(p7):  # hostapd wps_pin_checksum()
    acc = 0
    while p7:
        acc += 3 * (p7 % 10); p7 //= 10; acc += p7 % 10; p7 //= 10
    return (10 - acc % 10) % 10
half2 = next(f'{p:03d}{checksum(int(half1) * 1000 + p)}' for p in range(1000) if hm(authkey, secrets[0x1017], hm(authkey, f'{p:03d}{checksum(int(half1) * 1000 + p)}'.encode())[:16], pk_e, pk_r) == m3[0x1015])
print('PIN from E-Hash1 and E-Hash2:', half1 + half2, '(00000000 is the push-button password)')
