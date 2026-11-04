// DNS messages in wire format (RFC 1035), for resolvers without a JSON API
// such as Quad9. The answer is decoded into the shape of the DoH JSON API,
// with record data in the same presentation format Cloudflare's JSON uses, so
// callers can't tell the two apart.

import type { DohAnswer, DohResponse } from "./doh.ts"

export const TYPE_CODES: Readonly<Record<string, number>> = {
  A: 1,
  NS: 2,
  CNAME: 5,
  SOA: 6,
  PTR: 12,
  MX: 15,
  TXT: 16,
  AAAA: 28,
  SRV: 33,
  DS: 43,
  RRSIG: 46,
  DNSKEY: 48,
  CAA: 257,
}

/** "MX", "mx" or "15" -> 15; undefined for an unknown name. */
export const typeCode = (type: string): number | undefined => {
  const upper = type.toUpperCase()
  if (upper in TYPE_CODES) return TYPE_CODES[upper]
  return /^\d{1,5}$/.test(type) && Number(type) <= 0xffff ? Number(type) : undefined
}

// --- Query ----------------------------------------------------------------------

const RD = 0x0100
const CD = 0x0010
const DO = 0x8000
const OPT = 41

/** A query message: id 0, RD set, an EDNS OPT record with DO when `dnssec`, CD when not. */
export const encodeQuery = (name: string, type: number, dnssec: boolean): Uint8Array => {
  const labels = name.replace(/\.$/, "").split(".").filter((l) => l !== "")
  const encoder = new TextEncoder()
  const qname = labels.map((l) => encoder.encode(l))
  if (qname.some((l) => l.length > 63)) throw new Error(`label too long in ${name}`)
  const nameLength = qname.reduce((n, l) => n + 1 + l.length, 1)
  const bytes = new Uint8Array(12 + nameLength + 4 + 11)
  const view = new DataView(bytes.buffer)
  view.setUint16(2, dnssec ? RD : RD | CD)
  view.setUint16(4, 1) // QDCOUNT
  view.setUint16(10, 1) // ARCOUNT
  let at = 12
  for (const label of qname) {
    bytes[at++] = label.length
    bytes.set(label, at)
    at += label.length
  }
  at++ // root
  view.setUint16(at, type)
  view.setUint16(at + 2, 1) // IN
  at += 4
  at++ // OPT owner: root
  view.setUint16(at, OPT)
  view.setUint16(at + 2, 1232) // UDP payload size
  view.setUint32(at + 4, dnssec ? DO : 0) // extended RCODE, version, flags
  return bytes
}

// --- Answer ---------------------------------------------------------------------

class Reader {
  readonly view: DataView
  at = 0
  constructor(readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  }
  need(n: number) {
    if (this.at + n > this.bytes.length) throw new Error("truncated message")
  }
  u8() {
    this.need(1)
    return this.bytes[this.at++]!
  }
  u16() {
    this.need(2)
    const v = this.view.getUint16(this.at)
    this.at += 2
    return v
  }
  u32() {
    this.need(4)
    const v = this.view.getUint32(this.at)
    this.at += 4
    return v
  }
  take(n: number) {
    this.need(n)
    const v = this.bytes.subarray(this.at, this.at + n)
    this.at += n
    return v
  }
  /** A domain name, following compression pointers, with a trailing dot. */
  name(): string {
    const labels: string[] = []
    let at = this.at
    let resume: number | undefined
    for (let jumps = 0;;) {
      if (at >= this.bytes.length) throw new Error("truncated name")
      const len = this.bytes[at]!
      if (len === 0) {
        at++
        break
      }
      if ((len & 0xc0) === 0xc0) {
        if (at + 1 >= this.bytes.length || ++jumps > 64) throw new Error("bad name pointer")
        resume ??= at + 2
        at = ((len & 0x3f) << 8) | this.bytes[at + 1]!
        continue
      }
      if (len > 63) throw new Error("bad label")
      if (at + 1 + len > this.bytes.length) throw new Error("truncated name")
      labels.push(label(this.bytes.subarray(at + 1, at + 1 + len)))
      at += 1 + len
    }
    this.at = resume ?? at
    return labels.length === 0 ? "." : `${labels.join(".")}.`
  }
}

const decimal = (b: number) => `\\${String(b).padStart(3, "0")}`

const label = (bytes: Uint8Array): string =>
  Array.from(bytes, (b) =>
    b === 0x2e || b === 0x5c ? `\\${String.fromCharCode(b)}` : b > 0x20 && b < 0x7f ? String.fromCharCode(b) : decimal(b)).join("")

/** One character-string in quotes, as `"..."` with `"` and `\` escaped and non-printables as \DDD. */
const quoted = (bytes: Uint8Array): string =>
  `"${
    Array.from(bytes, (b) =>
      b === 0x22 || b === 0x5c ? `\\${String.fromCharCode(b)}` : b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : decimal(b)).join("")
  }"`

const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")

/** RFC 5952 text form: lowercase, longest run of two or more zero groups as `::`. */
export const ipv6 = (bytes: Uint8Array): string => {
  const groups = Array.from({ length: 8 }, (_, i) => (bytes[2 * i]! << 8) | bytes[2 * i + 1]!)
  let best = { start: -1, len: 1 }
  for (let i = 0; i < 8;) {
    if (groups[i] !== 0) {
      i++
      continue
    }
    let j = i
    while (j < 8 && groups[j] === 0) j++
    if (j - i > best.len) best = { start: i, len: j - i }
    i = j
  }
  const text = (g: ReadonlyArray<number>) => g.map((n) => n.toString(16)).join(":")
  return best.start < 0 ? text(groups) : `${text(groups.slice(0, best.start))}::${text(groups.slice(best.start + best.len))}`
}

const rdata = (reader: Reader, type: number, length: number): string => {
  const end = reader.at + length
  reader.need(length)
  const rest = () => reader.take(end - reader.at)
  switch (type) {
    case 1:
      if (length !== 4) break
      return Array.from(reader.take(4)).join(".")
    case 28:
      if (length !== 16) break
      return ipv6(reader.take(16))
    case 2:
    case 5:
    case 12:
      return reader.name()
    case 15:
      return `${reader.u16()} ${reader.name()}`
    case 33:
      return `${reader.u16()} ${reader.u16()} ${reader.u16()} ${reader.name()}`
    case 6:
      return [reader.name(), reader.name(), reader.u32(), reader.u32(), reader.u32(), reader.u32(), reader.u32()].join(" ")
    case 16: {
      const strings: string[] = []
      while (reader.at < end) strings.push(quoted(reader.take(reader.u8())))
      return strings.join(" ")
    }
    case 257: {
      const flags = reader.u8()
      const tag = new TextDecoder().decode(reader.take(reader.u8()))
      return `${flags} ${tag} ${quoted(rest())}`
    }
  }
  // RFC 3597 generic form.
  reader.at = end - length
  return `\\# ${length} ${hex(rest())}`
}

const record = (reader: Reader): DohAnswer & { readonly class: number } => {
  const name = reader.name()
  const type = reader.u16()
  const klass = reader.u16()
  const ttl = reader.u32()
  const length = reader.u16()
  const end = reader.at + length
  const data = rdata(reader, type, length)
  reader.at = end
  return { name, type, class: klass, TTL: ttl, data }
}

/** Decodes a response message into the JSON API's shape. Throws on a malformed message. */
export const decodeResponse = (bytes: Uint8Array): DohResponse => {
  const reader = new Reader(bytes)
  reader.u16() // id
  const flags = reader.u16()
  const counts = [reader.u16(), reader.u16(), reader.u16(), reader.u16()] as const
  for (let i = 0; i < counts[0]; i++) {
    reader.name()
    reader.take(4)
  }
  const section = (n: number) =>
    Array.from({ length: n }, () => record(reader)).map(({ name, type, TTL, data }) => ({ name, type, TTL, data }))
  const answer = section(counts[1])
  const authority = section(counts[2])
  return {
    Status: flags & 0x000f,
    TC: (flags & 0x0200) !== 0,
    RD: (flags & 0x0100) !== 0,
    RA: (flags & 0x0080) !== 0,
    AD: (flags & 0x0020) !== 0,
    CD: (flags & 0x0010) !== 0,
    ...(answer.length > 0 ? { Answer: answer } : {}),
    ...(authority.length > 0 ? { Authority: authority } : {}),
  }
}
