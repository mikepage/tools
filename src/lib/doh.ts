// DNS lookups from Cloudflare's 1.1.1.1 resolvers, Google's or Quad9's, all in
// the shape of the DoH JSON API (application/dns-json). Cloudflare and Google
// speak that API. Quad9 has no JSON API and its DoH endpoints refuse HTTP/1.1,
// which is all a Worker's fetch sends, so Quad9 is asked over DNS-over-TLS
// (RFC 7858) and dns-wire.ts turns its answer into the same shape.
// Shared by the DNS, email and network tools.

import { UpstreamError } from "../tools/Tool.ts"
import * as Wire from "./dns-wire.ts"
import { getJson, isArrayOf, isRecord, since } from "./http.ts"

type ResolverInfo =
  | { readonly label: string; readonly url: string }
  | { readonly label: string; readonly tls: string }

export const RESOLVERS = {
  cloudflare: { label: "Cloudflare 1.1.1.1", url: "https://cloudflare-dns.com/dns-query" },
  "cloudflare-security": { label: "Cloudflare 1.1.1.2 (malware)", url: "https://security.cloudflare-dns.com/dns-query" },
  "cloudflare-family": { label: "Cloudflare 1.1.1.3 (family)", url: "https://family.cloudflare-dns.com/dns-query" },
  google: { label: "Google 8.8.8.8", url: "https://dns.google/resolve" },
  quad9: { label: "Quad9 9.9.9.9 (malware)", tls: "dns.quad9.net" },
} as const satisfies Record<string, ResolverInfo>
export type Resolver = keyof typeof RESOLVERS
export const RESOLVER_NAMES = Object.keys(RESOLVERS) as ReadonlyArray<Resolver>

/** RCODE -> text. */
export const DNS_STATUS: Readonly<Record<number, string>> = {
  0: "No error",
  1: "Format error",
  2: "Server failure",
  3: "Non-existent domain",
  4: "Not implemented",
  5: "Query refused",
}

export interface DohAnswer {
  readonly name: string
  readonly type: number
  readonly TTL: number
  readonly data: string
}

export interface DohResponse {
  readonly Status: number
  readonly TC?: boolean
  readonly RD?: boolean
  readonly RA?: boolean
  readonly AD?: boolean
  readonly CD?: boolean
  readonly Answer?: ReadonlyArray<DohAnswer>
  readonly Authority?: ReadonlyArray<DohAnswer>
}

const isAnswer = (v: unknown): v is DohAnswer =>
  isRecord(v) && typeof v["name"] === "string" && typeof v["type"] === "number" && typeof v["TTL"] === "number" &&
  typeof v["data"] === "string"

const isResponse = (v: unknown): v is DohResponse =>
  isRecord(v) && typeof v["Status"] === "number" &&
  (v["Answer"] === undefined || isArrayOf(v["Answer"], isAnswer)) &&
  (v["Authority"] === undefined || isArrayOf(v["Authority"], isAnswer))

export interface QueryOptions {
  readonly resolver?: Resolver
  /** true (default) asks for validation (do=1); false disables checking (cd=1). */
  readonly dnssec?: boolean
  /** Milliseconds; default 5000. */
  readonly timeout?: number
}

/** One DoH query, with its round-trip time in milliseconds. Throws UpstreamError. */
export const query = async (name: string, type: string, options: QueryOptions = {}) => {
  const resolver: ResolverInfo = RESOLVERS[options.resolver ?? "cloudflare"]
  const dnssec = options.dnssec ?? true
  const timeout = options.timeout ?? 5000
  const what = `DNS lookup of ${name} ${type}`
  const start = performance.now()
  if ("tls" in resolver) {
    const response = await queryTls(resolver.tls, name, type, dnssec, timeout, what)
    return { response, ms: since(start) }
  }
  const url = new URL(resolver.url)
  url.searchParams.set("name", name)
  url.searchParams.set("type", type)
  url.searchParams.set(dnssec ? "do" : "cd", "1")
  const response = await getJson(url, isResponse, { headers: { accept: "application/dns-json" }, timeout, what })
  return { response, ms: since(start) }
}

/** One query over DNS-over-TLS: a fresh connection to port 853, two-byte length prefixes both ways. */
const queryTls = async (host: string, name: string, type: string, dnssec: boolean, timeout: number, what: string) => {
  const code = Wire.typeCode(type)
  if (code === undefined) throw new UpstreamError(`${what} failed: unknown record type`)
  const message = Wire.encodeQuery(name, code, dnssec)
  const framed = new Uint8Array(2 + message.length)
  new DataView(framed.buffer).setUint16(0, message.length)
  framed.set(message, 2)

  // Imported here, not at the top, so plain Node tests can still load this module.
  const { connect } = await import("cloudflare:sockets")
  const socket = connect({ hostname: host, port: 853 }, { secureTransport: "on", allowHalfOpen: false })
  let timer: ReturnType<typeof setTimeout> | undefined
  const exchange = async () => {
    await socket.opened
    const writer = socket.writable.getWriter()
    await writer.write(framed)
    writer.releaseLock()
    const reader = socket.readable.getReader()
    let buffer = new Uint8Array(0)
    for (;;) {
      if (buffer.length >= 2) {
        const length = (buffer[0]! << 8) | buffer[1]!
        if (buffer.length >= 2 + length) return Wire.decodeResponse(buffer.subarray(2, 2 + length))
      }
      const chunk = await reader.read()
      if (chunk.done) throw new Error("connection closed before the answer")
      const next = new Uint8Array(buffer.length + chunk.value.length)
      next.set(buffer)
      next.set(chunk.value, buffer.length)
      buffer = next
    }
  }
  try {
    return await Promise.race([
      exchange(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("no answer in time")), timeout)
      }),
    ])
  } catch (error) {
    throw new UpstreamError(`${what} failed: ${error instanceof Error ? error.message : String(error)}`)
  } finally {
    clearTimeout(timer)
    await socket.close().catch(() => undefined)
  }
}

/** The answers of one type, without the CNAME chain that led to them. */
export const answersOf = (response: DohResponse, typeCode: number): ReadonlyArray<DohAnswer> =>
  (response.Answer ?? []).filter((a) => a.type === typeCode)

/** TXT data arrives as quoted strings: `"part1" "part2"`. Each is one character-string of at most 255 bytes. */
export const txtStrings = (data: string): ReadonlyArray<string> => data.split(/"\s+"/).map((s) => s.replace(/^"|"$/g, ""))

/** The record's strings joined with no separator, as RFC 7208 §3.3 reads them. */
export const unquoteTxt = (data: string): string => txtStrings(data).join("")

export const noDot = (name: string): string => name.replace(/\.$/, "")
