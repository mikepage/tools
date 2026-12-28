// WHOIS lookup: a domain's registration data over the old port-43 protocol.
// Asks IANA for the TLD's WHOIS server, asks that registry, and follows a
// thin registry's referral to the registrar. Registrars often publish here
// what their RDAP leaves out, such as the reseller.

import { connect } from "cloudflare:sockets"
import { Code, Field, KeyValue, Lines, Muted, Note, Pre, Section, Status, Summary, Table } from "../app/ui.tsx"
import * as Doh from "../lib/doh.ts"
import { domainParam, isDomain } from "../lib/domain.ts"
import { since } from "../lib/http.ts"
import { optional } from "../lib/params.ts"
import { isPrivateAddress } from "../lib/smtp-submission-test.ts"
import { cleanServer, field, fieldAll, parseFields, queryFor, registrarServerOf, tldServerOf, type WhoisField } from "../lib/whois.ts"
import * as Tool from "./Tool.ts"

const IANA = "whois.iana.org"
/** Milliseconds for each server: DNS check, connect and the whole reply. */
const TIMEOUT = 8000
/** Replies are a few KB; anything past this is cut off. */
const MAX_BYTES = 128 * 1024

// --- Input ----------------------------------------------------------------------

export interface Input {
  readonly domain: string
  /** Ask only this server instead of following IANA's referral chain. */
  readonly server: string | null
}

export const parse = (query: Tool.Query): Input => {
  const domain = domainParam(query, ["domain"])
  const raw = optional(query, "server")
  if (raw === undefined) return { domain, server: null }
  const server = cleanServer(raw)
  if (/^[\d.]+$/.test(server) || raw.includes("[") || !isDomain(server)) {
    throw new Tool.InputError("server: expected a WHOIS server hostname such as whois.registrar.eu")
  }
  return { domain, server }
}

// --- Result ---------------------------------------------------------------------

export type Role = "iana" | "registry" | "registrar" | "server"

export interface Hop {
  readonly role: Role
  readonly server: string
  readonly query: string
  readonly queryTimeMs: number
  readonly fields: ReadonlyArray<WhoisField>
  readonly text: string
  readonly truncated: boolean
}

export interface Result {
  readonly domain: string
  /** Facts from the most specific reply that has them: registrar first, then registry. */
  readonly registrar: string | null
  readonly reseller: string | null
  readonly updated: string | null
  readonly created: string | null
  readonly expires: string | null
  readonly status: ReadonlyArray<string>
  readonly nameservers: ReadonlyArray<string>
  readonly dnssec: string | null
  readonly hops: ReadonlyArray<Hop>
  /** Why the chain stopped early, e.g. a registrar server that did not answer. */
  readonly warning: string | null
}

// --- SSRF guard -----------------------------------------------------------------
// Referrals come from other servers' replies and `server` from the visitor,
// so every server is resolved and checked before the connect.

const addresses = async (host: string, type: "A" | "AAAA"): Promise<ReadonlyArray<string>> => {
  const { response } = await Doh.query(host, type, { timeout: TIMEOUT })
  return Doh.answersOf(response, type === "A" ? 1 : 28).map((a) => a.data)
}

const assertPublic = async (server: string, fail: (message: string) => Error): Promise<void> => {
  const all = (await Promise.all([addresses(server, "A"), addresses(server, "AAAA")])).flat()
  if (all.length === 0) throw fail(`${server} does not resolve to any address.`)
  if (all.some(isPrivateAddress)) throw fail(`${server} resolves to a private or reserved address.`)
}

// --- Port 43 --------------------------------------------------------------------

const reason = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** Sends one query and reads until the server closes the connection. */
const ask = async (server: string, query: string): Promise<{ text: string; truncated: boolean; ms: number }> => {
  const start = performance.now()
  const socket = connect({ hostname: server, port: 43 }, { allowHalfOpen: false })
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Tool.UpstreamError(`${server} did not answer within ${TIMEOUT / 1000} s.`)), TIMEOUT)
  })
  const exchange = async () => {
    try {
      await socket.opened
    } catch (e) {
      throw new Tool.UpstreamError(`Could not connect to ${server}:43: ${reason(e)}`)
    }
    const writer = socket.writable.getWriter()
    await writer.write(new TextEncoder().encode(`${query}\r\n`))
    writer.releaseLock()
    const reader = socket.readable.getReader()
    const chunks: Array<Uint8Array> = []
    let size = 0
    let truncated = false
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
      size += value.byteLength
      if (size >= MAX_BYTES) {
        truncated = true
        break
      }
    }
    const bytes = new Uint8Array(size)
    let offset = 0
    for (const c of chunks) {
      bytes.set(c.subarray(0, Math.min(c.byteLength, size - offset)), offset)
      offset += c.byteLength
    }
    return { text: new TextDecoder().decode(bytes.subarray(0, MAX_BYTES)), truncated }
  }
  try {
    const { text, truncated } = await Promise.race([exchange(), deadline])
    return { text, truncated, ms: since(start) }
  } catch (e) {
    if (e instanceof Tool.UpstreamError) throw e
    throw new Tool.UpstreamError(`${server}: ${reason(e)}`)
  } finally {
    clearTimeout(timer)
    await socket.close().catch(() => undefined)
  }
}

const hop = async (role: Role, server: string, query: string): Promise<Hop> => {
  const { text, truncated, ms } = await ask(server, query)
  return { role, server, query, queryTimeMs: ms, fields: parseFields(text), text, truncated }
}

// --- The lookup -----------------------------------------------------------------

const NOT_FOUND = /no match|not found|no data found|no entries found|status:\s*free|is free|available for registration/i

/** The facts, from the last hop that has each one. */
const summarize = (domain: string, hops: ReadonlyArray<Hop>, warning: string | null): Result => {
  const answers = hops.filter((h) => h.role !== "iana").reverse()
  const pick = (...keys: ReadonlyArray<string>) => {
    for (const h of answers) {
      const v = field(h.fields, ...keys)
      if (v) return v
    }
    return null
  }
  const all = (key: string) => answers.map((h) => fieldAll(h.fields, key)).find((v) => v.length > 0) ?? []
  return {
    domain,
    registrar: pick("Registrar", "Registrar Name", "Sponsoring Registrar"),
    reseller: pick("Reseller", "Reseller Name"),
    updated: pick("Updated Date", "Last Updated", "Last Modified", "Changed", "Modified"),
    created: pick("Creation Date", "Created", "Registered On", "Registration Date"),
    expires: pick("Registrar Registration Expiration Date", "Registry Expiry Date", "Expiry Date", "Expiration Date", "paid-till"),
    status: all("Domain Status").length > 0 ? all("Domain Status") : all("Status"),
    nameservers: [...new Set((all("Name Server").length > 0 ? all("Name Server") : all("nserver")).map((n) => n.toLowerCase().split(/\s/)[0]!))],
    dnssec: pick("DNSSEC"),
    hops,
    warning,
  }
}

export const lookup = async (input: Input): Promise<Result> => {
  const { domain } = input

  if (input.server) {
    await assertPublic(input.server, (m) => new Tool.InputError(`server: ${m}`))
    return summarize(domain, [await hop("server", input.server, queryFor(input.server, domain))], null)
  }

  const tld = domain.slice(domain.lastIndexOf(".") + 1)
  const iana = await hop("iana", IANA, tld)
  const registry = tldServerOf(iana.fields)
  if (!registry) throw new Tool.UpstreamError(`IANA lists no WHOIS server for ".${tld}".`)

  await assertPublic(registry, (m) => new Tool.UpstreamError(m))
  const reg = await hop("registry", registry, queryFor(registry, domain))
  if (reg.fields.length < 3 && NOT_FOUND.test(reg.text)) {
    throw new Tool.UpstreamError(`Domain "${domain}" not found at ${registry}.`)
  }

  // Thin registries (.com, .net) name the registrar's server; follow it once.
  const referral = registrarServerOf(reg.fields)
  if (!referral || referral === registry) return summarize(domain, [iana, reg], null)
  try {
    await assertPublic(referral, (m) => new Tool.UpstreamError(m))
    return summarize(domain, [iana, reg, await hop("registrar", referral, queryFor(referral, domain))], null)
  } catch (e) {
    if (!(e instanceof Tool.UpstreamError)) throw e
    return summarize(domain, [iana, reg], `Registrar server ${referral}: ${e.message}`)
  }
}

// --- Views ----------------------------------------------------------------------

const Form = ({ query }: { readonly query: Tool.Query }) => (
  <>
    <Field label="Domain" name="domain" value={query["domain"]} placeholder="example.com" grow autofocus />
    <Field label="Server (optional)" name="server" value={query["server"]} placeholder="whois.registrar.eu" />
  </>
)

const ROLE: Readonly<Record<Role, string>> = { iana: "IANA", registry: "Registry", registrar: "Registrar", server: "Server" }

const Result = ({ result }: { readonly result: Result }) => {
  const last = result.hops.at(-1)
  return (
    <>
      <Summary
        items={[
          ["Registrar", result.registrar ?? "unknown"],
          ["Reseller", result.reseller ?? "none"],
          ["Servers", result.hops.map((h) => h.server).join(" → ")],
          ["Time", `${result.hops.reduce((t, h) => t + h.queryTimeMs, 0)} ms`],
        ]}
      />
      {result.warning ? <Section><Status level="warn">{result.warning}</Status></Section> : null}
      <Section title="Registration">
        <KeyValue
          rows={[
            ["Domain", <Code>{result.domain}</Code>],
            ["Registrar", result.registrar],
            ["Reseller", result.reseller ?? <Muted>not published</Muted>],
            ["Created", result.created],
            ["Updated", result.updated],
            ["Expires", result.expires],
            ["DNSSEC", result.dnssec],
            ["Status", result.status.length ? <Lines items={result.status.map((s) => s.split(" ")[0]!)} /> : null],
            ["Nameservers", result.nameservers.length ? <Lines items={result.nameservers} /> : null],
          ]}
        />
      </Section>

      <Section title="Servers asked">
        <Table
          head={["Role", "Server", "Query", "Fields", "ms"]}
          rows={result.hops.map((h) => [ROLE[h.role], <Code>{h.server}</Code>, <Code>{h.query}</Code>, h.fields.length, h.queryTimeMs])}
        />
      </Section>

      {result.hops.filter((h) => h.role !== "iana").reverse().map((h) => (
        <Section key={h.role} title={<>{ROLE[h.role]} reply · <Code>{h.server}</Code></>}>
          <Pre>{h.text.trim()}</Pre>
          {h.truncated ? <Note>Cut off at {MAX_BYTES / 1024} KB.</Note> : null}
        </Section>
      ))}

      <Note>
        Port 43 over a raw TCP socket from the Worker{last ? `, last answer from ${last.server}` : ""}. RDAP can name a
        reseller, but for gTLDs it is optional and only the registrar can publish it; registrars such as registrar.eu show it
        here and leave it out of RDAP. Since January 2025 ICANN no longer requires gTLD registrars to run port 43, so this
        works only while they keep it up.
      </Note>
    </>
  )
}

export const whoisLookup = Tool.make<Input, Result>({
  slug: "whois-lookup",
  title: "WHOIS lookup",
  summary: "Registration data over port-43 WHOIS, following IANA to the registry and the registrar: shows the reseller that RDAP often hides.",
  category: "DNS & domains",
  params: {
    domain: { description: "Domain to look up", required: true },
    server: { description: "Ask only this WHOIS server instead of following the referrals from IANA" },
  },
  parse,
  run: lookup,
  Form,
  Result,
  examples: [
    { label: "cloudflare.com", query: "domain=cloudflare.com" },
    { label: "sidn.nl", query: "domain=sidn.nl" },
    { label: "via whois.registrar.eu", query: "domain=euro-mit-staal.com&server=whois.registrar.eu" },
  ],
})
