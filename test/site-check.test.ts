import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { parseTarget, toCheck, verdictOf } from "../src/tools/site-check.tsx"
import { startWorker, type TestWorker } from "./helpers.ts"

describe("site-check, offline", () => {
  it("cleans up a URL or bare host", () => {
    expect(parseTarget("Example.COM")).toEqual({ url: "https://example.com/", host: "example.com" })
    expect(parseTarget(" http://www.example.com./a?b=1#c ")).toEqual({ url: "http://www.example.com/a?b=1", host: "www.example.com" })
    expect(parseTarget("185.182.57.119").host).toBe("185.182.57.119")
    expect(() => parseTarget("ftp://example.com")).toThrow(/^url: expected an http or https URL/)
    expect(() => parseTarget("nope")).toThrow(/^url:/)
  })

  it("reads check-host.net's node answers", () => {
    const info = ["it", "Italy", "Milan", "185.119.19.182", "AS6517"] as const
    expect(toCheck(info, [[1, 0.2898, "OK", "200", "185.182.57.119"]])).toMatchObject({
      location: "Milan, Italy",
      countryCode: "IT",
      state: "ok",
      httpStatus: 200,
      ms: 290,
      ip: "185.182.57.119",
    })
    expect(toCheck(info, [[0, 3.08, "Connection timed out", null, null]])).toMatchObject({ state: "timeout", message: "Connection timed out" })
    expect(toCheck(info, [[0, 0.1, "Service Unavailable", "503", "1.2.3.4"]])).toMatchObject({ state: "http-error", httpStatus: 503 })
    expect(toCheck(info, [[0, 0.1, "Connection refused", null, null]])).toMatchObject({ state: "error" })
    expect(toCheck(info, null)).toMatchObject({ state: "pending" })
    expect(toCheck(info, [null])).toMatchObject({ state: "pending" })
    expect(toCheck(info, [{ message: "Invalid host" }])).toMatchObject({ state: "error", message: "Invalid host" })
  })

  it("gives a verdict over the checks that answered", () => {
    const c = (state: "ok" | "timeout" | "pending") => ({ location: "x", state })
    expect(verdictOf([c("ok"), c("ok"), c("pending")])).toEqual({ verdict: "up", counts: { up: 2, down: 0, pending: 1 } })
    expect(verdictOf([c("ok"), c("timeout")]).verdict).toBe("partial")
    expect(verdictOf([c("timeout"), c("timeout")]).verdict).toBe("down")
    expect(verdictOf([c("pending")]).verdict).toBe("unknown")
  })
})

describe("site-check", () => {
  let worker: TestWorker
  beforeAll(async () => {
    worker = await startWorker({ module: "src/tools/site-check.tsx", export: "siteCheck" })
  })
  afterAll(() => worker?.dispose())

  it("checks a site from several locations", { timeout: 40_000 }, async () => {
    const { status, text } = await worker.get(`/site-check/api?domain=${encodeURIComponent("www.cloudflare.com")}&nodes=3`)
    expect(status).toBe(200)
    const body = JSON.parse(text)
    expect(body.url).toBe("https://www.cloudflare.com/")
    expect(["up", "partial"]).toContain(body.verdict)
    expect(body.direct.state).toBe("ok")
    expect(body.dns.a.length).toBeGreaterThan(0)
    expect(body.locations.length).toBeGreaterThan(0)
  })

  it("rejects bad input with 400 and names the parameter", async () => {
    for (const [q, param] of [["", "url"], ["url=nope", "url"], ["domain=ftp://example.com", "domain"], ["url=example.com&nodes=99", "nodes"]] as const) {
      const { status, text } = await worker.get(`/site-check/api?${q}`)
      expect(status, q).toBe(400)
      expect(JSON.parse(text).error, q).toMatch(new RegExp(`^${param}:`))
    }
  })
})
