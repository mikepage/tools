import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { field, parseFields, queryFor, registrarServerOf, tldServerOf } from "../src/lib/whois.ts"
import { startWorker, type TestWorker } from "./helpers.ts"

describe("whois parser", () => {
  it("reads Key: value lines and stops at the >>> notice", () => {
    const fields = parseFields([
      "   Domain Name: EXAMPLE.COM",
      "   Registrar WHOIS Server: whois.registrar.eu",
      "% a comment",
      "Reseller: Qweb Feel free",
      ">>> Last update of whois database: 2026-11-09T15:00:00Z <<<",
      "Terms: not a field",
    ].join("\r\n"))
    expect(field(fields, "reseller")).toBe("Qweb Feel free")
    expect(registrarServerOf(fields)).toBe("whois.registrar.eu")
    expect(field(fields, "Last update of whois database")).toBe("2026-11-09T15:00:00Z")
    expect(field(fields, "Terms")).toBeNull()
  })

  it("joins SIDN's indented blocks under an empty key", () => {
    const fields = parseFields("Reseller:\n   TransIP\n   Vondellaan 47\n\nDNSSEC: yes\n")
    expect(field(fields, "Reseller")).toBe("TransIP, Vondellaan 47")
    expect(field(fields, "DNSSEC")).toBe("yes")
  })

  it("finds the TLD server in IANA's reply and the right query per server", () => {
    expect(tldServerOf(parseFields("domain:       COM\nwhois:        whois.verisign-grs.com\n"))).toBe("whois.verisign-grs.com")
    expect(queryFor("whois.verisign-grs.com", "a.com")).toBe("domain a.com")
    expect(queryFor("whois.denic.de", "a.de")).toBe("-T dn,ace a.de")
    expect(queryFor("whois.registrar.eu", "a.com")).toBe("a.com")
  })
})

let worker: TestWorker
beforeAll(async () => {
  worker = await startWorker({ module: "src/tools/whois-lookup.tsx", export: "whoisLookup" })
})
afterAll(() => worker?.dispose())

const get = (path: string) => worker.get(path)

describe("whois-lookup", () => {
  it("follows IANA, Verisign and the registrar for a .com", async () => {
    const { status, text } = await get("/whois-lookup/api?domain=euro-mit-staal.com")
    expect(status).toBe(200)
    const body = JSON.parse(text)
    expect(body.hops.map((h: { role: string }) => h.role)).toEqual(["iana", "registry", "registrar"])
    expect(body.hops[1].server).toBe("whois.verisign-grs.com")
    expect(body.hops[2].server).toBe("whois.registrar.eu")
    expect(body.reseller).toEqual(expect.any(String))
    expect(body.registrar).toMatch(/Hosting Concepts/)
    expect(body.nameservers.length).toBeGreaterThan(0)
  })

  it("reads the reseller from SIDN for a .nl", async () => {
    const body = JSON.parse((await get("/whois-lookup/api?domain=recratest.nl")).text)
    expect(body.hops.map((h: { server: string }) => h.server)).toEqual(["whois.iana.org", "whois.domain-registry.nl"])
    expect(body.reseller).toMatch(/TransIP/)
  })

  it("asks only the given server", async () => {
    const body = JSON.parse((await get("/whois-lookup/api?domain=euro-mit-staal.com&server=whois.registrar.eu")).text)
    expect(body.hops).toHaveLength(1)
    expect(body.hops[0]).toMatchObject({ role: "server", server: "whois.registrar.eu" })
  })

  it("rejects bad input with 400 and names the parameter", async () => {
    for (const [q, param] of [["", "domain"], ["domain=not%20a%20domain", "domain"], ["domain=a.com&server=10.0.0.1", "server"], ["domain=a.com&server=localhost", "server"]]) {
      const { status, text } = await get(`/whois-lookup/api?${q}`)
      expect(status, q).toBe(400)
      expect(JSON.parse(text).error, q).toMatch(new RegExp(`^${param}:`))
    }
  })

  it("answers 502 for an unregistered domain", async () => {
    const { status, text } = await get("/whois-lookup/api?domain=this-domain-should-not-exist-mikepage-7f3a9.com")
    expect(status).toBe(502)
    expect(JSON.parse(text).error).toContain("not found")
  })

  it("renders the reseller and the raw replies in the page", async () => {
    const { status, text } = await get("/whois-lookup?domain=euro-mit-staal.com")
    expect(status).toBe(200)
    expect(text).toContain("Reseller")
    expect(text).toContain("whois.registrar.eu")
  })
})
