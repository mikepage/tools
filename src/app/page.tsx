// What the pages share: the title with its intro, and an icon per tool.

import { Text } from "@cloudflare/kumo/components/text"
import {
  AddressBookIcon,
  CloudIcon,
  EnvelopeSimpleIcon,
  GlobeIcon,
  HashIcon,
  type Icon,
  IdentificationCardIcon,
  LinkIcon,
  ListMagnifyingGlassIcon,
  MapPinIcon,
  MonitorIcon,
  PulseIcon,
  ShieldCheckIcon,
  TreeStructureIcon,
  WrenchIcon,
} from "@phosphor-icons/react"
import type { ReactNode } from "react"

export const PageHeader = (props: { readonly title: string; readonly children: ReactNode }) => (
  <div className="flex flex-col gap-2">
    <h1 className="text-2xl font-semibold wrap-anywhere">{props.title}</h1>
    <Text variant="secondary" DANGEROUS_className="max-w-prose text-pretty">{props.children}</Text>
  </div>
)

const ICONS: Readonly<Record<string, Icon>> = {
  browserinfo: MonitorIcon,
  "cloudflare-edge": CloudIcon,
  "dmarc-validator": ShieldCheckIcon,
  "dns-discovery": ListMagnifyingGlassIcon,
  "dns-lookup": GlobeIcon,
  "external-link-scanner": LinkIcon,
  "ip-info": MapPinIcon,
  "ipv6-utils": HashIcon,
  "rdap-lookup": IdentificationCardIcon,
  "site-check": PulseIcon,
  "smtp-submission-test": EnvelopeSimpleIcon,
  "spf-validator": TreeStructureIcon,
  "whois-lookup": AddressBookIcon,
}

export const ToolIcon = ({ slug }: { readonly slug: string }) => {
  const ToolIcon = ICONS[slug] ?? WrenchIcon
  return <ToolIcon aria-hidden size={20} className="mt-0.5 shrink-0 text-kumo-brand" />
}
