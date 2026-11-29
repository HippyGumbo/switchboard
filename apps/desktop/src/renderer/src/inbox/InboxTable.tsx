import { Fragment, useMemo, type JSX, type KeyboardEvent, type MouseEvent } from 'react'
import {
  createColumnHelper,
  createExpandedRowModel,
  FlexRender,
  rowExpandingFeature,
  tableFeatures,
  useTable,
  type Row
} from '@tanstack/react-table'
import type { InboxPullRequest } from '@sb/api-contract'
import { Badge } from '@/components/ui/badge'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table'
import { cn } from '@/lib/utils'
import { jiraText, rowAge } from './inbox-model'

const features = tableFeatures({ rowExpandingFeature, expandedRowModel: createExpandedRowModel() })
const helper = createColumnHelper<typeof features, InboxPullRequest>()

const stopPropagation = (e: MouseEvent) => e.stopPropagation()

function columnsAt(now: Date) {
  return helper.columns([
    helper.display({
      id: 'title',
      header: 'Title',
      cell: ({ row: { original: pr } }) => (
        <span className="flex items-center gap-2">
          <a href={pr.url} target="_blank" rel="noreferrer" onClick={stopPropagation}>
            {pr.title}
          </a>
          {pr.isDraft && <Badge variant="outline">draft</Badge>}
          {pr.state !== 'open' && (
            <Badge variant="secondary">{pr.state === 'merged' ? 'Merged' : 'Closed'}</Badge>
          )}
        </span>
      )
    }),
    helper.display({
      id: 'pr',
      header: 'Pull request',
      cell: ({ row: { original: pr } }) => `${pr.repo} #${pr.number}`
    }),
    helper.accessor('author', { header: 'Author' }),
    helper.accessor('role', { header: 'Role' }),
    helper.accessor('ciState', { header: 'CI' }),
    helper.display({
      id: 'stack',
      header: 'Stack',
      cell: ({ row: { original: pr } }) =>
        pr.stack === null ? '' : `${pr.stack.index} of ${pr.stack.size}`
    }),
    helper.display({
      id: 'age',
      header: 'Age',
      cell: ({ row: { original: pr } }) => rowAge(pr.lastActivityAt, now)
    }),
    helper.display({
      id: 'jira',
      header: 'Jira',
      cell: ({ row: { original: pr } }) =>
        pr.jira?.status === 'found' ? (
          <>
            <a href={pr.jira.url} target="_blank" rel="noreferrer" onClick={stopPropagation}>
              {pr.jira.key}
            </a>{' '}
            {pr.jira.summary}
          </>
        ) : (
          jiraText(pr.jira)
        )
    })
  ])
}

type InboxRowModel = Row<typeof features, InboxPullRequest>

const expandProps = (row: InboxRowModel) => ({
  tabIndex: 0,
  'aria-expanded': row.getIsExpanded(),
  onClick: () => row.toggleExpanded(),
  onKeyDown: (e: KeyboardEvent) => {
    if (e.key === 'Enter') row.toggleExpanded()
  }
})

/** A PR row, followed by its Jira AC when expanded. */
function InboxRow({ row, width }: { row: InboxRowModel; width: number }): JSX.Element {
  const pr = row.original
  const canExpand = row.getCanExpand()
  const jira = pr.jira?.status === 'found' ? pr.jira : null
  return (
    <>
      <TableRow
        className={cn(
          pr.isDraft && 'opacity-60',
          pr.state !== 'open' && 'text-muted-foreground',
          canExpand && 'cursor-pointer'
        )}
        {...(canExpand && expandProps(row))}
      >
        {row.getAllCells().map((cell) => (
          <TableCell key={cell.id}>
            <FlexRender cell={cell} />
          </TableCell>
        ))}
      </TableRow>
      {row.getIsExpanded() && jira && (
        <TableRow>
          <TableCell colSpan={width} className="whitespace-pre-wrap">
            {jira.acceptanceCriteria ?? 'No acceptance criteria'}
          </TableCell>
        </TableRow>
      )}
    </>
  )
}

/** One tab's open rows, then its recently closed rows; a row with a found Jira issue expands to its AC. */
export function InboxTable(props: {
  open: InboxPullRequest[]
  closed: InboxPullRequest[]
  now: Date
}): JSX.Element {
  const { open, closed, now } = props
  const data = useMemo(() => [...open, ...closed], [open, closed])
  const columns = useMemo(() => columnsAt(now), [now])
  const table = useTable({
    features,
    columns,
    data,
    getRowId: (pr) => `${pr.repo}#${pr.number}`,
    getRowCanExpand: (row) => row.original.jira?.status === 'found',
    autoResetExpanded: false
  })
  const width = columns.length

  return (
    <Table>
      <TableHeader>
        {table.getHeaderGroups().map((group) => (
          <TableRow key={group.id}>
            {group.headers.map((header) => (
              <TableHead key={header.id}>
                <table.FlexRender header={header} />
              </TableHead>
            ))}
          </TableRow>
        ))}
      </TableHeader>
      <TableBody>
        {table.getRowModel().rows.map((row, i) => (
          <Fragment key={row.id}>
            {i === open.length && (
              <TableRow>
                <TableCell colSpan={width} className="font-medium text-muted-foreground">
                  Recently closed
                </TableCell>
              </TableRow>
            )}
            <InboxRow row={row} width={width} />
          </Fragment>
        ))}
      </TableBody>
    </Table>
  )
}
