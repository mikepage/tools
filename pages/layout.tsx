import "../src/app.css"
import { Link } from "@cloudflare/kumo/components/link"
import { WrenchIcon } from "@phosphor-icons/react"
import type { ReactNode } from "react"

export default function Layout({ children }: { readonly children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-kumo-canvas text-base text-kumo-default">
      <header className="border-b border-kumo-hairline bg-kumo-base">
        <div className="mx-auto flex w-full max-w-4xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <a href="/" className="flex items-center gap-2 text-lg font-semibold">
            <WrenchIcon aria-hidden size={20} weight="bold" className="text-kumo-brand" />
            tools
          </a>
          <nav className="flex gap-4" aria-label="Elsewhere">
            <Link variant="plain" href="https://github.com/mikepage/tools">Source</Link>
            <Link variant="plain" href="https://mikepage.nl">mikepage.nl</Link>
          </nav>
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-4xl grow flex-col gap-6 px-4 py-8 sm:px-6">{children}</main>
      <footer className="border-t border-kumo-hairline text-sm text-kumo-subtle">
        <div className="mx-auto w-full max-w-4xl px-4 py-5 sm:px-6">
          Void, React and Kumo on Cloudflare Workers. No <code className="font-mono">nodejs_compat</code>, no JavaScript in your
          browser.
        </div>
      </footer>
    </div>
  )
}
