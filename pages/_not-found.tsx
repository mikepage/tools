import { Link } from "@cloudflare/kumo/components/link"
import { PageHeader } from "../src/app/page.tsx"

export default function NotFound() {
  return (
    <PageHeader title="Not found">
      There is no tool here. <Link href="/">All tools</Link>
    </PageHeader>
  )
}
