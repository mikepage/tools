import { defineHandler, defineHead, type InferProps } from "void"
import { tools } from "../src/tools/index.ts"

export type Props = InferProps<typeof loader>

// Icons are components, so they stay out of the props; the page looks them up by slug.
export const loader = defineHandler(() => ({
  tools: tools.map(({ slug, title, summary, category }) => ({ slug, title, summary, category })),
}))

export const head = defineHead(() => ({
  title: "tools",
  titleTemplate: "",
  meta: [{ name: "description", content: "Network and email tools: DNS, DMARC, SPF, RDAP, SMTP, IPv6 and more." }],
}))
