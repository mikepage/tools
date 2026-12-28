// Running and responding. Every tool gets:
//
//   GET /<slug>       the page: the form, and the result when there is a query
//   GET /<slug>/api   the same run as JSON: the result, or { error } with 400/502
//
// GET /api.json lists the tools and their parameters (the CLI reads it).
//
// The loaders in pages/ and the handlers in routes/ call these one by one.

import { type AnyTool, InputError, type Query, UpstreamError, type Visitor, visitorFrom } from "../tools/Tool.ts"

interface Failure {
  readonly status: 400 | 500 | 502
  readonly message: string
}

type Run = { readonly ok: true; readonly input: unknown; readonly result: unknown } | ({ readonly ok: false } & Failure)

/** Parses the query and runs the tool; every failure becomes a status and a message. */
export const runTool = async (tool: AnyTool, query: Query, visitor: Visitor): Promise<Run> => {
  try {
    const input = tool.parse(query, visitor)
    const result = await tool.run(input, visitor)
    return { ok: true, input, result }
  } catch (error) {
    if (error instanceof InputError) return { ok: false, status: 400, message: error.message }
    if (error instanceof UpstreamError) return { ok: false, status: 502, message: error.message }
    // Anything else is a bug in the tool.
    console.error(`${tool.slug} failed`, error)
    return { ok: false, status: 500, message: "Internal error" }
  }
}

const json = (body: unknown, status = 200): Response =>
  Response.json(body, { status, headers: { "access-control-allow-origin": "*", "cache-control": "no-store" } })

const queryOf = (request: Request): Query => Object.fromEntries(new URL(request.url).searchParams)

export const catalog = (tools: ReadonlyArray<AnyTool>): Response =>
  json(
    tools.map((t) => ({
      slug: t.slug,
      title: t.title,
      summary: t.summary,
      category: t.category,
      params: t.params,
      api: `/${t.slug}/api`,
    })),
  )

/** GET /<slug>/api: the run as JSON. */
export const toolApi = async (tool: AnyTool, request: Request): Promise<Response> => {
  const run = await runTool(tool, queryOf(request), visitorFrom(request))
  const response = run.ok ? json(run.result) : json({ error: run.message }, run.status)
  for (const [name, value] of Object.entries(tool.responseHeaders ?? {})) response.headers.set(name, value)
  return response
}

export type Outcome =
  | { readonly _tag: "Empty" }
  | { readonly _tag: "Failed"; readonly message: string }
  | { readonly _tag: "Done"; readonly input: unknown; readonly result: unknown }

/** GET /<slug>: what the page shows, and its status. It runs the tool when there is a query. */
export const toolPage = async (
  tool: AnyTool,
  request: Request,
): Promise<{ readonly status: 200 | Failure["status"]; readonly query: Query; readonly outcome: Outcome }> => {
  const query = queryOf(request)
  if (Object.keys(query).length === 0 && !tool.autorun) return { status: 200, query, outcome: { _tag: "Empty" } }
  const run = await runTool(tool, query, visitorFrom(request))
  return run.ok
    ? { status: 200, query, outcome: { _tag: "Done", input: run.input, result: run.result } }
    : { status: run.status, query, outcome: { _tag: "Failed", message: run.message } }
}
