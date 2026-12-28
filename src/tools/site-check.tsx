// Site check: is a website down for everyone, or only for you? It asks
// check-host.net's nodes around the world to load the URL, loads it once from
// the Worker itself, and looks up the host's A and AAAA records. A site that
// loads everywhere but not from your own network usually means the host's
// firewall blocks your IP address.

import { Text } from "@cloudflare/kumo/components/text"
import { Code, Field, KeyValue, type Level, Link, Muted, Section, Status, Summary, Table } from "../app/ui.tsx"
import * as Doh from "../lib/doh.ts"
import { isDomain } from "../lib/domain.ts"
import { getJson, isRecord, since } from "../lib/http.ts"
import { integer, required } from "../lib/params.ts"
import * as Tool from "./Tool.ts"

const CHECK_HOST = "https://check-host.net"
/** How long to wait for check-host's nodes before showing what came back. */
const POLL_DEADLINE_MS = 15_000
const POLL_INTERVAL_MS = 1_500
const DIRECT_TIMEOUT_MS = 10_000

const HEADERS = {
  "user-agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "accept-language": "en-US,en;q=0.9",
}

// --- Input ----------------------------------------------------------------------

export interface Input {
  readonly url: string
  readonly host: string
  readonly nodes: number
}

const IPV4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/

/** A URL or bare host, as people paste it: `example.com`, `https://Example.com/path`. Defaults to https. */
export const parseTarget = (raw: string, key = "url"): { readonly url: string; readonly host: string } => {
  const trimmed = raw.trim()
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  let url: URL
  try {
    url = new URL(withScheme)
  } catch {
    throw new Tool.InputError(`${key}: expected a URL or host such as example.com`)
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Tool.InputError(`${key}: expected an http or https URL`)
  const host = url.hostname.replace(/\.$/, "")
  if (!isDomain(host) && !IPV4.test(host)) throw new Tool.InputError(`${key}: expected a URL or host such as example.com`)
  url.hostname = host
  url.hash = ""
  url.username = ""
  url.password = ""
  return { url: url.href, host }
}

// `domain` is accepted as an alias for `url`.
export const parse = (query: Tool.Query): Input => {
  const key = ["url", "domain"].find((k) => query[k]?.trim()) ?? "url"
  return {
    ...parseTarget(required(query, key, "example.com"), key),
    nodes: integer(query, "nodes", { min: 3, max: 20, fallback: 10 }),
  }
}

// --- Result ---------------------------------------------------------------------

/** ok: an HTTP answer below 400. http-error: an answer of 400 or more. pending: no answer before the deadline. */
export type State = "ok" | "http-error" | "timeout" | "error" | "pending"

export interface Check {
  readonly location: string
  readonly country?: string | undefined
  readonly countryCode?: string | undefined
  readonly city?: string | undefined
  readonly state: State
  readonly httpStatus?: number | undefined
  readonly ms?: number | undefined
  /** The IP address the check connected to. */
  readonly ip?: string | undefined
  readonly message?: string | undefined
}

export interface DirectCheck extends Check {
  /** Where the redirects ended, when there were any. */
  readonly finalUrl?: string | undefined
}

export type Verdict = "up" | "down" | "partial" | "unknown"

export interface Result {
  readonly url: string
  readonly host: string
  readonly verdict: Verdict
  /** One line on what the verdict means. */
  readonly message: string
  readonly counts: { readonly up: number; readonly down: number; readonly pending: number }
  readonly dns: {
    readonly a: ReadonlyArray<string>
    readonly aaaa: ReadonlyArray<string>
    readonly error?: string | undefined
  }
  /** The URL loaded from the Worker itself, at the Cloudflare location that served this request. */
  readonly direct: DirectCheck
  /** check-host.net's nodes. */
  readonly locations: ReadonlyArray<Check>
  readonly report?: string | undefined
  readonly error?: string | undefined
}

const stateOf = (status: number | undefined, message: string): State =>
  status !== undefined
    ? status < 400 ? "ok" : "http-error"
    : /time(d)?\s*out|timeout/i.test(message)
    ? "timeout"
    : "error"

// --- check-host.net -------------------------------------------------------------

/** check-host's node info: [country code, country, city, node IP, ASN]. */
type NodeInfo = readonly [string, string, string, ...unknown[]]

interface Started {
  readonly request_id: string
  readonly permanent_link?: string
  readonly nodes: Readonly<Record<string, NodeInfo>>
}

const isNodeInfo = (v: unknown): v is NodeInfo =>
  Array.isArray(v) && typeof v[0] === "string" && typeof v[1] === "string" && typeof v[2] === "string"

const isStarted = (v: unknown): v is Started =>
  isRecord(v) && typeof v["request_id"] === "string" && isRecord(v["nodes"]) &&
  Object.values(v["nodes"]).every(isNodeInfo)

/**
 * One node's answer from /check-result. `null` while it is still checking;
 * `[[ok, seconds, message, status, ip]]` when done, e.g. `[[1, 0.29, "OK", "200", "185.182.57.119"]]`
 * or `[[0, 3.08, "Connection timed out", null, null]]`.
 */
export const toCheck = (info: NodeInfo, answer: unknown): Check => {
  const [countryCode, country, city] = info
  const where = { location: city === country || city === "" ? country : `${city}, ${country}`, country, countryCode: countryCode.toUpperCase(), city }
  if (answer === null || answer === undefined) return { ...where, state: "pending" }
  const first: unknown = Array.isArray(answer) ? answer[0] : undefined
  if (first === null || first === undefined) return { ...where, state: "pending", message: "The node gave no result" }
  if (!Array.isArray(first)) {
    const message = isRecord(first) && typeof first["message"] === "string" ? first["message"] : "No result"
    return { ...where, state: "error", message }
  }
  const [, seconds, message, status, ip] = first as ReadonlyArray<unknown>
  const httpStatus = typeof status === "string" || typeof status === "number" ? Number(status) || undefined : undefined
  const text = typeof message === "string" ? message : ""
  return {
    ...where,
    state: stateOf(httpStatus, text),
    httpStatus,
    ms: typeof seconds === "number" ? Math.round(seconds * 1000) : undefined,
    ip: typeof ip === "string" ? ip : undefined,
    message: text || undefined,
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const checkHost = async (input: Input): Promise<{ readonly locations: ReadonlyArray<Check>; readonly report?: string | undefined }> => {
  const start = new URL("/check-http", CHECK_HOST)
  start.searchParams.set("host", input.url)
  start.searchParams.set("max_nodes", String(input.nodes))
  const headers = { accept: "application/json" }
  const started = await getJson(start, isStarted, { headers, timeout: 8000, what: "check-host.net" })
  const nodes = Object.entries(started.nodes)
  const resultUrl = new URL(`/check-result/${encodeURIComponent(started.request_id)}`, CHECK_HOST)
  const begin = performance.now()
  let answers: Record<string, unknown> = {}
  for (;;) {
    await sleep(POLL_INTERVAL_MS)
    answers = await getJson(resultUrl, isRecord, { headers, timeout: 5000, what: "check-host.net" })
    const done = nodes.every(([node]) => answers[node] !== null && answers[node] !== undefined)
    if (done || since(begin) + POLL_INTERVAL_MS > POLL_DEADLINE_MS) break
  }
  return {
    locations: nodes.map(([node, info]) => toCheck(info, answers[node])).sort((a, b) => a.location.localeCompare(b.location)),
    report: started.permanent_link,
  }
}

// --- The Worker's own check -------------------------------------------------------

const describe = (error: unknown): string =>
  error instanceof DOMException && error.name === "TimeoutError"
    ? `Timed out after ${DIRECT_TIMEOUT_MS / 1000} s`
    : error instanceof Error
    ? error.message
    : String(error)

const direct = async (input: Input, visitor: Tool.Visitor): Promise<DirectCheck> => {
  const colo = typeof visitor.cf?.["colo"] === "string" ? visitor.cf["colo"] : undefined
  const location = colo ? `Cloudflare ${colo}` : "Cloudflare"
  const begin = performance.now()
  try {
    const response = await fetch(input.url, { headers: HEADERS, redirect: "follow", signal: AbortSignal.timeout(DIRECT_TIMEOUT_MS) })
    const ms = since(begin)
    await response.body?.cancel()
    return {
      location,
      state: stateOf(response.status, ""),
      httpStatus: response.status,
      ms,
      message: response.statusText || undefined,
      finalUrl: response.url && response.url !== input.url ? response.url : undefined,
    }
  } catch (error) {
    const message = describe(error)
    return { location, state: stateOf(undefined, message), ms: since(begin), message }
  }
}

// --- DNS ------------------------------------------------------------------------

const addresses = async (host: string): Promise<Result["dns"]> => {
  if (IPV4.test(host)) return { a: [host], aaaa: [] }
  try {
    const [a, aaaa] = await Promise.all([Doh.query(host, "A"), Doh.query(host, "AAAA")])
    return {
      a: Doh.answersOf(a.response, 1).map((r) => r.data),
      aaaa: Doh.answersOf(aaaa.response, 28).map((r) => r.data),
      error: a.response.Status !== 0 ? Doh.DNS_STATUS[a.response.Status] ?? `DNS error ${a.response.Status}` : undefined,
    }
  } catch (error) {
    return { a: [], aaaa: [], error: error instanceof Error ? error.message : String(error) }
  }
}

// --- Verdict --------------------------------------------------------------------

const isUp = (c: Check) => c.state === "ok"

/** Up everywhere, down everywhere or partly down, over every check that answered. */
export const verdictOf = (checks: ReadonlyArray<Check>): { readonly verdict: Verdict; readonly counts: Result["counts"] } => {
  const answered = checks.filter((c) => c.state !== "pending")
  const up = answered.filter(isUp).length
  const counts = { up, down: answered.length - up, pending: checks.length - answered.length }
  const verdict: Verdict = answered.length === 0 ? "unknown" : up === answered.length ? "up" : up === 0 ? "down" : "partial"
  return { verdict, counts }
}

export const messageOf = (verdict: Verdict, checks: ReadonlyArray<Check>, dns: Result["dns"]): string => {
  switch (verdict) {
    case "up":
      return "Up everywhere. If it doesn't load for you, the problem is between your network and the server: most often the host's firewall has blocked your IP address. Ask the host to unblock it."
    case "partial":
      return "Partly down: some locations can't load it. That is a network problem along the way, or a firewall that blocks some countries or networks. If yours is one of them, your IP address may be blocked."
    case "down": {
      if (dns.a.length === 0 && dns.aaaa.length === 0) return `Down for everyone: the host has no A or AAAA records${dns.error ? ` (${dns.error})` : ""}.`
      const statuses = [...new Set(checks.flatMap((c) => (c.state === "http-error" && c.httpStatus ? [c.httpStatus] : [])))]
      if (statuses.length > 0 && checks.every((c) => c.state === "http-error" || c.state === "pending")) {
        return `Down for everyone: the server answers, but with an error (HTTP ${statuses.join(", ")}).`
      }
      return "Down for everyone: no location could load it."
    }
    case "unknown":
      return "No location answered in time. Try again in a minute."
  }
}

export const run = async (input: Input, visitor: Tool.Visitor): Promise<Result> => {
  const [dns, self, remote] = await Promise.all([
    addresses(input.host),
    direct(input, visitor),
    checkHost(input).then(
      (r) => ({ ...r, error: undefined }),
      (error: unknown) => ({ locations: [], report: undefined, error: error instanceof Error ? error.message : String(error) }),
    ),
  ])
  const checks = [self, ...remote.locations]
  const { verdict, counts } = verdictOf(checks)
  return {
    url: input.url,
    host: input.host,
    verdict,
    message: messageOf(verdict, checks, dns),
    counts,
    dns,
    direct: self,
    locations: remote.locations,
    report: remote.report,
    error: remote.error,
  }
}

// --- Views ----------------------------------------------------------------------

const Form = ({ query }: { readonly query: Tool.Query }) => (
  <>
    <Field label="URL or host" name="url" value={query["url"] ?? query["domain"]} placeholder="example.com" grow autofocus />
    <Field label="Locations" name="nodes" value={query["nodes"]} placeholder="10" type="number" />
  </>
)

const LEVELS: Readonly<Record<State, Level | undefined>> = {
  ok: "ok",
  "http-error": "warn",
  timeout: "bad",
  error: "bad",
  pending: undefined,
}

const LABELS: Readonly<Record<State, string>> = {
  ok: "OK",
  "http-error": "HTTP error",
  timeout: "Timeout",
  error: "Error",
  pending: "No answer yet",
}

const VERDICTS: Readonly<Record<Verdict, readonly [Level, string]>> = {
  up: ["ok", "Up everywhere"],
  partial: ["warn", "Partly down"],
  down: ["bad", "Down everywhere"],
  unknown: ["warn", "Unknown"],
}

const StateCell = ({ check }: { readonly check: Check }) => {
  const level = LEVELS[check.state]
  const label = check.state === "ok" || check.state === "pending" ? LABELS[check.state] : check.message ?? LABELS[check.state]
  return level ? <Status level={level}>{label}</Status> : <Muted>{label}</Muted>
}

const row = (check: Check) => [
  check.location,
  <StateCell check={check} />,
  check.httpStatus ?? "",
  check.ms !== undefined ? `${check.ms} ms` : "",
  check.ip ? <Code>{check.ip}</Code> : "",
]

const Result = ({ result }: { readonly result: Result }) => {
  const [level, label] = VERDICTS[result.verdict]
  return (
    <>
      <Section>
        <Text as="h2" variant="heading" size="lg"><Status level={level}>{label}</Status></Text>
        <p>{result.message}</p>
      </Section>
      <Summary
        items={[
          ["Up", result.counts.up],
          ["Down", result.counts.down],
          ...(result.counts.pending > 0 ? [["No answer", result.counts.pending] as const] : []),
          ["URL", result.url],
        ]}
      />
      <Section title="Locations">
        <Table head={["Location", "Status", "HTTP", "Time", "IP"]} rows={[result.direct, ...result.locations].map(row)} />
        {result.error ? <Status level="warn">{result.error}</Status> : null}
      </Section>
      <Section title="Details">
        <KeyValue
          rows={[
            ["A", result.dns.a.length > 0 ? <Code>{result.dns.a.join(", ")}</Code> : "none"],
            ["AAAA", result.dns.aaaa.length > 0 ? <Code>{result.dns.aaaa.join(", ")}</Code> : "none"],
            ["DNS", result.dns.error],
            ["Redirected to", result.direct.finalUrl ? <Code>{result.direct.finalUrl}</Code> : undefined],
            ["Your IP", <Link href="/ip-info">IP info</Link>],
            ["Full report", result.report ? <Link href={result.report}>check-host.net</Link> : undefined],
          ]}
        />
      </Section>
    </>
  )
}

export const siteCheck = Tool.make<Input, Result>({
  slug: "site-check",
  title: "Site check",
  summary: "Is a website down for everyone or just for you? Loads it from locations around the world.",
  category: "Web",
  params: {
    url: { description: "URL or host to check (alias: domain); https is assumed", required: true },
    nodes: { description: "How many check-host.net locations to ask, 3 to 20", default: "10" },
  },
  parse,
  run,
  Form,
  Result,
  examples: [
    { label: "cloudflare.com", query: "url=cloudflare.com" },
    { label: "A page on example.com", query: "url=https://example.com/index.html" },
  ],
})
