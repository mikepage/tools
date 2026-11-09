// Pure helpers of the WHOIS lookup: the reply parser and the referral rules.
// Kept apart from the tool, which imports `cloudflare:sockets`, so plain Node
// tests can load them.

/** One `Key: value` pair, in reply order. Keys keep the server's spelling. */
export type WhoisField = readonly [key: string, value: string]

const FIELD = /^\s*([A-Za-z][A-Za-z0-9 /().'-]{0,60}?)\s*:\s*(.*?)\s*$/

/**
 * The `Key: value` lines of a WHOIS reply. Comments (`%`, `#`) are skipped and
 * the legal notice after `>>>` is dropped. A key with an empty value takes
 * the indented lines under it, joined with ", " (SIDN writes
 * `Reseller:` and the name and address on the lines below).
 */
export const parseFields = (text: string): Array<WhoisField> => {
  const fields: Array<WhoisField> = []
  const lines = text.replace(/\r/g, "").split("\n")
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (/^\s*>>>/.test(line)) {
      const last = line.match(/>>>\s*(.+?)\s*:\s*(.+?)\s*<<</)
      if (last) fields.push([last[1]!, last[2]!])
      break
    }
    if (/^\s*[%#]/.test(line) || /^\s*https?:\/\//i.test(line)) continue
    const m = line.match(FIELD)
    if (!m) continue
    let value = m[2]!
    if (value === "") {
      const block: Array<string> = []
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1]!) && !FIELD.test(lines[i + 1]!)) block.push(lines[++i]!.trim())
      value = block.join(", ")
    }
    if (value) fields.push([m[1]!, value])
  }
  return fields
}

const norm = (key: string) => key.toLowerCase().replace(/[^a-z]/g, "")

/** The first value of any of `keys`, compared without case, spaces or punctuation. */
export const field = (fields: ReadonlyArray<WhoisField>, ...keys: ReadonlyArray<string>): string | null => {
  const wanted = keys.map(norm)
  for (const want of wanted) {
    const hit = fields.find(([k]) => norm(k) === want)
    if (hit) return hit[1]
  }
  return null
}

/** Every value of `key`, e.g. all `Name Server` lines. */
export const fieldAll = (fields: ReadonlyArray<WhoisField>, key: string): Array<string> =>
  fields.filter(([k]) => norm(k) === norm(key)).map(([, v]) => v)

/** A WHOIS server name from a referral, without scheme, port or path. */
export const cleanServer = (value: string): string =>
  value.trim().toLowerCase().replace(/^[a-z]+:\/\//, "").split(/[/:\s]/)[0]!.replace(/\.$/, "")

/** The TLD's WHOIS server from IANA's reply (`whois:`, or `refer:` on older replies). */
export const tldServerOf = (fields: ReadonlyArray<WhoisField>): string | null => {
  const server = field(fields, "whois", "refer")
  return server ? cleanServer(server) : null
}

/** The registrar's WHOIS server named in a thin registry's reply, if any. */
export const registrarServerOf = (fields: ReadonlyArray<WhoisField>): string | null => {
  const server = field(fields, "Registrar WHOIS Server", "Whois Server", "ReferralServer")
  return server ? cleanServer(server) : null
}

/** What to send: most servers take the bare name, a few want flags. */
export const queryFor = (server: string, domain: string): string => {
  if (server === "whois.denic.de") return `-T dn,ace ${domain}`
  if (server === "whois.verisign-grs.com" || server === "whois.crsnic.net") return `domain ${domain}`
  if (server === "whois.jprs.jp") return `${domain}/e`
  return domain
}
