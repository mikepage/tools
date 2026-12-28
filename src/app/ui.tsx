// Small building blocks for tool forms and results, on Kumo's components.
//
// The pages send no JavaScript to the browser, so everything here has to work
// as plain HTML. That is why Select and Check are native controls in Kumo's
// style: Kumo's own ones only respond once React runs in the browser.

import { Input, inputVariants } from "@cloudflare/kumo/components/input"
import { Label } from "@cloudflare/kumo/components/label"
import { LayerCard } from "@cloudflare/kumo/components/layer-card"
import { Table as KumoTable } from "@cloudflare/kumo/components/table"
import { Text } from "@cloudflare/kumo/components/text"
import { CaretDownIcon, CheckCircleIcon, CheckIcon, WarningIcon, XCircleIcon } from "@phosphor-icons/react"
import { Fragment, type ReactNode } from "react"

export { Link } from "@cloudflare/kumo/components/link"

// --- Forms ----------------------------------------------------------------------

export const Field = (props: {
  readonly label: string
  readonly name: string
  readonly value?: string | undefined
  readonly placeholder?: string
  readonly grow?: boolean
  readonly autofocus?: boolean
  readonly type?: "text" | "search" | "number"
}) => (
  <div className={`flex min-w-0 flex-col gap-2 ${props.grow ? "sm:grow sm:basis-64" : ""}`}>
    <Label htmlFor={props.name}>{props.label}</Label>
    {/* Kumo ties its own `label` to the input in the browser; this one works without JavaScript. */}
    <Input
      type={props.type ?? "text"}
      id={props.name}
      aria-label={props.label}
      name={props.name}
      defaultValue={props.value ?? ""}
      placeholder={props.placeholder ?? ""}
      autoFocus={props.autofocus ?? false}
      autoComplete="off"
      spellCheck={false}
      autoCapitalize="off"
      className="w-full"
    />
  </div>
)

export const Select = (props: {
  readonly label: string
  readonly name: string
  readonly value?: string | undefined
  readonly options: ReadonlyArray<readonly [value: string, label: string]>
}) => (
  <div className="flex flex-col gap-2">
    <Label htmlFor={props.name}>{props.label}</Label>
    <div className="relative">
      <select
        id={props.name}
        name={props.name}
        defaultValue={props.value}
        className={`${inputVariants({ focusIndicator: true })} w-full cursor-pointer appearance-none pr-9`}
      >
        {props.options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      <CaretDownIcon aria-hidden className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-kumo-subtle" />
    </div>
  </div>
)

/** A checkbox that submits `on` when checked, and `off` via a hidden input when not. */
export const Check = (props: { readonly label: string; readonly name: string; readonly checked: boolean }) => (
  <label className="flex h-9 cursor-pointer items-center gap-2 text-base text-kumo-default">
    <input type="hidden" name={props.name} value="off" />
    <span className="relative flex size-4">
      <input
        type="checkbox"
        name={props.name}
        value="on"
        defaultChecked={props.checked}
        className="peer size-4 cursor-pointer appearance-none rounded-sm bg-kumo-base ring ring-kumo-line outline-none checked:bg-kumo-contrast checked:ring-kumo-contrast focus-visible:ring-2 focus-visible:ring-kumo-brand"
      />
      <CheckIcon aria-hidden weight="bold" size={12} className="pointer-events-none invisible absolute inset-0.5 text-kumo-inverse peer-checked:visible" />
    </span>
    {props.label}
  </label>
)

// --- Text -----------------------------------------------------------------------

/** Short text such as "5 min" stays on one line; the long texts next to it wrap instead. */
const isShort = (text: ReactNode, max: number) => typeof text === "number" || (typeof text === "string" && text.length <= max)

/** Inline code: names, addresses, records. Long ones wrap anywhere. */
export const Code = (props: { readonly children: ReactNode }) => (
  <Text as="code" variant="mono" DANGEROUS_className={isShort(props.children, 20) ? "whitespace-nowrap" : "wrap-anywhere"}>
    {props.children}
  </Text>
)

/** A block of text as a server sent it. */
export const Pre = (props: { readonly children: string }) => (
  <Text as="pre" variant="mono" DANGEROUS_className="leading-relaxed whitespace-pre-wrap wrap-anywhere">{props.children}</Text>
)

/** Less important words inside a line. */
export const Muted = (props: { readonly children: ReactNode }) => <span className="text-kumo-subtle">{props.children}</span>

/** A less important paragraph. */
export const Note = (props: { readonly children: ReactNode }) => <Text variant="secondary">{props.children}</Text>

/** Short pieces of code, one per line. */
export const Lines = (props: { readonly items: ReadonlyArray<string> }) => (
  <>
    {props.items.map((item, i) => (
      <Fragment key={i}>
        {i > 0 ? <br /> : null}
        <Code>{item}</Code>
      </Fragment>
    ))}
  </>
)

export type Level = "ok" | "warn" | "bad"

const LEVELS = {
  ok: { Icon: CheckCircleIcon, label: "OK", color: "text-kumo-success" },
  warn: { Icon: WarningIcon, label: "Warning", color: "text-kumo-warning" },
  bad: { Icon: XCircleIcon, label: "Problem", color: "text-kumo-danger" },
}

/** A status line with an icon for its level in front. */
export const Status = (props: { readonly level: Level; readonly children?: ReactNode }) => {
  const { Icon, label, color } = LEVELS[props.level]
  return (
    <span className="inline-flex max-w-full items-start gap-1.5 align-top">
      <Icon role="img" aria-label={label} weight="fill" className={`mt-[0.125em] size-[1.125em] shrink-0 ${color}`} />
      <span className="min-w-0 wrap-anywhere">{props.children}</span>
    </span>
  )
}

/** Findings under each other. */
export const List = (props: { readonly items: ReadonlyArray<ReactNode> }) => (
  <ul className="flex flex-col gap-2">{props.items.map((item, i) => <li key={i}>{item}</li>)}</ul>
)

// --- Results --------------------------------------------------------------------

/** One part of a result: a card, with its title above it. */
export const Section = (props: { readonly title?: ReactNode; readonly id?: string; readonly children: ReactNode }) =>
  props.title === undefined
    ? <LayerCard className="flex flex-col gap-3 p-4 text-base">{props.children}</LayerCard>
    : (
      <LayerCard id={props.id} className="scroll-mt-4">
        <LayerCard.Secondary>
          <h2 className="min-w-0 wrap-anywhere">{props.title}</h2>
        </LayerCard.Secondary>
        <LayerCard.Primary className="gap-3 p-4">{props.children}</LayerCard.Primary>
      </LayerCard>
    )

/** Label/value pairs. Rows whose value is null, undefined or empty are left out. */
export const KeyValue = (props: { readonly rows: ReadonlyArray<readonly [string, ReactNode]> }) => (
  <dl className="grid gap-x-6 gap-y-0.5 sm:grid-cols-[minmax(8rem,max-content)_1fr] sm:gap-y-2">
    {props.rows.filter(([, v]) => v !== null && v !== undefined && v !== "").map(([k, v]) => (
      <Fragment key={k}>
        <dt className="text-kumo-subtle">{k}</dt>
        <dd className="mb-2 min-w-0 wrap-anywhere sm:mb-0">{v}</dd>
      </Fragment>
    ))}
  </dl>
)

const MIN_WIDTH = ["", "", "", "min-w-lg", "min-w-2xl", "min-w-2xl"]

/** A table with a header row, edge to edge in its section. On a phone a wide one scrolls sideways. */
export const Table = (props: {
  readonly head: ReadonlyArray<string>
  readonly rows: ReadonlyArray<ReadonlyArray<ReactNode>>
}) => (
  <div className="-mx-4 overflow-x-auto first:-mt-4 last:-mb-4">
    {/* Long code keeps a readable width when the columns get narrow. */}
    <KumoTable className={`${MIN_WIDTH[props.head.length] ?? ""} [&_td]:align-top [&_td_code.wrap-anywhere]:inline-block [&_td_code.wrap-anywhere]:min-w-40 [&_td:first-child]:pl-4 [&_th:first-child]:pl-4`}>
      <KumoTable.Header>
        <KumoTable.Row>
          {props.head.map((h, i) => <KumoTable.Head key={i}>{h}</KumoTable.Head>)}
        </KumoTable.Row>
      </KumoTable.Header>
      <KumoTable.Body>
        {props.rows.map((row, i) => (
          <KumoTable.Row key={i}>
            {row.map((cell, j) => <KumoTable.Cell key={j} className={isShort(cell, 12) ? "whitespace-nowrap" : ""}>{cell}</KumoTable.Cell>)}
          </KumoTable.Row>
        ))}
      </KumoTable.Body>
    </KumoTable>
  </div>
)

/** Small facts above a result: "Status No error, Time 12 ms, Resolver Cloudflare". */
export const Summary = (props: { readonly items: ReadonlyArray<readonly [string, ReactNode]> }) =>
  props.items.length === 0 ? null : (
    <LayerCard>
      <dl className="flex flex-wrap gap-x-10 gap-y-4 p-4">
        {props.items.map(([k, v]) => (
          <div key={k} className="flex min-w-0 flex-col gap-0.5">
            <dt className="text-sm text-kumo-subtle">{k}</dt>
            <dd className="text-lg font-semibold wrap-anywhere">{v}</dd>
          </div>
        ))}
      </dl>
    </LayerCard>
  )
