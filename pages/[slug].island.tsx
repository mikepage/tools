// GET /<slug>: the page every tool gets: form, result or error, and the
// matching API URL. Plain HTML, like the overview; the form is a GET form.

import { Banner } from "@cloudflare/kumo/components/banner"
import { Breadcrumbs } from "@cloudflare/kumo/components/breadcrumbs"
import { Button } from "@cloudflare/kumo/components/button"
import { LayerCard } from "@cloudflare/kumo/components/layer-card"
import { Link } from "@cloudflare/kumo/components/link"
import { XCircleIcon } from "@phosphor-icons/react"
import { PageHeader } from "../src/app/page.tsx"
import { Code } from "../src/app/ui.tsx"
import { toolBySlug } from "../src/tools/index.ts"
import type { Props } from "./[slug].server"

export default function ToolPage({ slug, query, outcome }: Props) {
  const tool = toolBySlug(slug)!
  const qs = new URLSearchParams(query).toString()
  const apiPath = `/${slug}/api${qs ? `?${qs}` : ""}`
  return (
    <>
      <div>
        <Breadcrumbs size="sm">
          <Breadcrumbs.Link href="/">tools</Breadcrumbs.Link>
          <Breadcrumbs.Separator />
          <Breadcrumbs.Current>{tool.category}</Breadcrumbs.Current>
        </Breadcrumbs>
        <PageHeader title={tool.title}>{tool.summary}</PageHeader>
      </div>
      <div className="flex flex-col gap-3">
        <LayerCard>
          <form method="get" action={`/${slug}`} className="flex flex-col gap-4 p-4 sm:flex-row sm:flex-wrap sm:items-end">
            <tool.Form query={query} />
            <Button type="submit" variant="primary" className="w-full justify-center sm:w-max">Run</Button>
          </form>
        </LayerCard>
        {outcome._tag === "Empty" && tool.examples.length > 0
          ? (
            <p className="flex flex-wrap gap-x-4 gap-y-1 text-kumo-subtle">
              Try {tool.examples.map((e) => <Link key={e.query} href={`/${slug}?${e.query}`}>{e.label}</Link>)}
            </p>
          )
          : null}
      </div>
      {outcome._tag === "Failed"
        ? <Banner variant="error" icon={<XCircleIcon weight="fill" />} title="Error" description={outcome.message} className="wrap-anywhere" />
        : null}
      {outcome._tag === "Done" ? <tool.Result result={outcome.result} input={outcome.input} /> : null}
      <p className="text-sm text-kumo-subtle">
        JSON: <Link href={apiPath} className="inline"><Code>{apiPath}</Code></Link>
      </p>
    </>
  )
}
