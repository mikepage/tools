import { defineHandler, defineHead } from "void"
import { type Outcome, toolPage } from "../src/app/handler.ts"
import { toolBySlug } from "../src/tools/index.ts"
import type { Query } from "../src/tools/Tool.ts"

export interface Props {
  readonly slug: string
  readonly query: Query
  readonly outcome: Outcome
}

export const loader = defineHandler<Props>(async (c) => {
  const tool = toolBySlug(c.req.param("slug"))
  if (!tool) return c.notFound()
  const { status, query, outcome } = await toolPage(tool, c.req.raw)
  c.status(status)
  for (const [name, value] of Object.entries(tool.responseHeaders ?? {})) c.header(name, value)
  return { slug: tool.slug, query, outcome }
})

export const head = defineHead<Props>((_, { slug }) => {
  const tool = toolBySlug(slug)!
  return { title: tool.title, meta: [{ name: "description", content: tool.summary }] }
})
