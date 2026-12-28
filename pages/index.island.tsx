// GET /: the overview, every tool by category. An `.island` page is plain HTML:
// it has no islands, so no JavaScript goes to the browser.

import { LayerCard } from "@cloudflare/kumo/components/layer-card"
import { Link } from "@cloudflare/kumo/components/link"
import { Text } from "@cloudflare/kumo/components/text"
import { PageHeader, ToolIcon } from "../src/app/page.tsx"
import { CATEGORIES } from "../src/tools/Tool.ts"
import type { Props } from "./index.server"

export default function Home({ tools }: Props) {
  return (
    <>
      <PageHeader title="tools">
        Network and email tools. Every tool is a page and a JSON API, in one Cloudflare Worker, built with Void, React and
        Kumo. <Link href="https://github.com/mikepage/tools">How it's built</Link>
      </PageHeader>
      {CATEGORIES.map((category) => (
        <section key={category} className="flex flex-col gap-3">
          <Text as="h2" variant="heading">{category}</Text>
          <ul className="grid gap-3 sm:grid-cols-2">
            {tools.filter((t) => t.category === category).map((t) => (
              <li key={t.slug}>
                <LayerCard render={<a href={`/${t.slug}`} />} className="flex h-full gap-3 p-4 hover:bg-kumo-tint">
                  <ToolIcon slug={t.slug} />
                  <span className="flex min-w-0 flex-col gap-1">
                    <span className="font-semibold">{t.title}</span>
                    <span className="text-kumo-subtle">{t.summary}</span>
                  </span>
                </LayerCard>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  )
}
