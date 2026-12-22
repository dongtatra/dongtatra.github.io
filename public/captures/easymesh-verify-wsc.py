#!/usr/bin/env python3
"""Check the WSC M1/M2/M8 exchanges carried in IEEE 1905.1 AP-Autoconfiguration
WSC CMDUs (message type 0x0009) of an EasyMesh capture.

CMDU fragments (same source and Message ID, Fragment ID 0, 1, ...; the last one
has flag 0x80) are reassembled first. For every M2 (and M8) it
  * finds the M1 with the same Enrollee Nonce,
  * looks up AuthKey and KeyWrapKey for its (Enrollee, Registrar) nonce pair
    in a key log (the Registrar uses a fresh DH key and nonce per message),
  * recomputes the Authenticator  = HMAC-SHA256(AuthKey, M1 || M2*)[0:8]
    (M2* is M2 without its Authenticator attribute, WSC 2.0 section 7.4;
    prplMesh computes the M8 Authenticator over M1 || M8* the same way),
  * decrypts Encrypted Settings with AES-128-CBC (IV = first 16 bytes) and
    checks the Key Wrap Authenticator = HMAC-SHA256(AuthKey, settings)[0:8].

Usage: verify-wsc.py capture.pcap wsc-keys.txt
Key log lines: "ENonce <hex> RNonce <hex> AuthKey <hex> KeyWrapKey <hex>"
Needs the python 'cryptography' package for AES.
"""
import hashlib
import hmac
import struct
import sys

from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes

WSC_ATTR = {
    0x1001: "AP Channel", 0x1003: "Authentication Type", 0x100f: "Encryption Type",
    0x101e: "Key Wrap Authenticator", 0x1020: "MAC Address", 0x1027: "Network Key",
    0x1045: "SSID", 0x1049: "Vendor Extension", 0x1005: "Authenticator",
}


def pcap_frames(path):
    data = open(path, "rb").read()
    magic = struct.unpack("<I", data[:4])[0]
    endian = "<" if magic in (0xA1B2C3D4, 0xA1B23C4D) else ">"
    off, n = 24, 0
    while off + 16 <= len(data):
        _, _, incl, _ = struct.unpack(endian + "IIII", data[off:off + 16])
        n += 1
        yield n, data[off + 16:off + 16 + incl]
        off += 16 + incl


def tlvs_1905(frame):
    """Yield (type, value) for each TLV of a 1905 CMDU, or nothing."""
    if struct.unpack(">H", frame[12:14])[0] != 0x893A:
        return
    off = 14 + 8
    while off + 3 <= len(frame):
        t, ln = frame[off], struct.unpack(">H", frame[off + 1:off + 3])[0]
        yield t, frame[off + 3:off + 3 + ln]
        if t == 0:
            return
        off += 3 + ln


def wsc_attrs(buf):
    off = 0
    while off + 4 <= len(buf):
        t, ln = struct.unpack(">HH", buf[off:off + 4])
        yield t, buf[off + 4:off + 4 + ln], off
        off += 4 + ln


def attr(buf, want):
    for t, v, _ in wsc_attrs(buf):
        if t == want:
            return v
    return None


def main(pcap, keylog):
    keys = {}
    for line in open(keylog):
        f = line.split()
        if len(f) == 8:
            keys[(f[1], f[3])] = (bytes.fromhex(f[5]), bytes.fromhex(f[7]))

    m1s, m2s = {}, []
    pending = {}
    for n, fr in pcap_frames(pcap):
        if len(fr) < 22 or struct.unpack(">H", fr[12:14])[0] != 0x893A:
            continue
        if struct.unpack(">H", fr[16:18])[0] != 0x0009:
            continue
        mid, frag, flags = struct.unpack(">HBB", fr[18:22])
        key = (fr[6:12], mid)
        frames, body = pending.pop(key, ([], b""))
        frames.append(n)
        body += fr[22:]
        if not flags & 0x80:               # more fragments follow
            pending[key] = (frames, body)
            continue
        label = "+".join(map(str, frames))
        for t, v in tlvs_1905(fr[:14] + fr[14:22] + body):
            if t != 0x11:                  # WSC TLV
                continue
            mtype = attr(v, 0x1022)[0]
            if mtype == 0x04:
                m1s[attr(v, 0x101A).hex()] = (label, v)
            elif mtype in (0x05, 0x0C):
                m2s.append((label, v))

    ok = True
    for n, m2 in m2s:
        en, rn = attr(m2, 0x101A).hex(), attr(m2, 0x1039).hex()
        kind = "M2" if attr(m2, 0x1022)[0] == 0x05 else "M8"
        if en not in m1s or (en, rn) not in keys:
            print(f"frame {n}: {kind} for ENonce {en}: no M1 or no key, skipped")
            ok = False
            continue
        m1n, m1 = m1s[en]
        authkey, kwk = keys[(en, rn)]
        print(f"frame {n}: {kind} answering the M1 in frame {m1n} (RNonce {rn})")

        # M2 Authenticator: last attribute, 0x1005 length 8
        last = list(wsc_attrs(m2))[-1]
        assert last[0] == 0x1005, "Authenticator is not the last attribute"
        m2_star = m2[:last[2]]
        calc = hmac.new(authkey, m1 + m2_star, hashlib.sha256).digest()[:8]
        good = calc == last[1]
        ok &= good
        print(f"  Authenticator   wire {last[1].hex()}  computed {calc.hex()}  "
              f"{'OK' if good else 'MISMATCH'}")

        es = attr(m2, 0x1018)
        iv, ct = es[:16], es[16:]
        dec = Cipher(algorithms.AES(kwk), modes.CBC(iv)).decryptor()
        pt = dec.update(ct) + dec.finalize()
        pad = pt[-1]
        good_pad = 1 <= pad <= 16 and pt[-pad:] == bytes([pad]) * pad
        pt = pt[:-pad]
        print(f"  Encrypted Settings: IV {iv.hex()}, {len(ct)} bytes ciphertext, "
              f"PKCS#7 padding {pad} {'OK' if good_pad else 'BAD'}")
        ok &= good_pad
        for t, v, off in wsc_attrs(pt):
            name = WSC_ATTR.get(t, hex(t))
            if t == 0x1045:
                shown = repr(v.decode(errors="replace"))
            elif t == 0x1027:
                shown = repr(v.decode(errors="replace"))
            elif t in (0x1003, 0x100F):
                shown = "0x%04x" % struct.unpack(">H", v)[0]
            elif t == 0x1049 and v[:3] == b"\x00\x37\x2a":
                sub = v[3:]
                parts = []
                i = 0
                while i + 2 <= len(sub):
                    sid, sl = sub[i], sub[i + 1]
                    parts.append(f"subelement {sid:#04x} = {sub[i + 2:i + 2 + sl].hex()}")
                    i += 2 + sl
                shown = "WFA " + ", ".join(parts)
            else:
                shown = v.hex()
            print(f"    {t:#06x} {name:<24} {shown}")
            if t == 0x101E:
                kwa = hmac.new(authkey, pt[:off], hashlib.sha256).digest()[:8]
                good = kwa == v
                ok &= good
                print(f"    Key Wrap Authenticator computed {kwa.hex()}  "
                      f"{'OK' if good else 'MISMATCH'}")
    print("ALL OK" if ok and m2s else "FAILED")
    return 0 if ok and m2s else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1], sys.argv[2]))
