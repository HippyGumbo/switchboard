import { useEffect, useState, type JSX } from 'react'
import type { ApiClient } from '@sb/api-client'
import type { Health } from '@sb/api-contract'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { footerText, TABS, tabRows } from './inbox-model'
import { InboxTable } from './InboxTable'
import { useInbox } from './use-inbox'

/** The connected window: the inbox in one tab per role, and a footer with sync status. */
export function InboxScreen(props: { client: ApiClient; health: Health }): JSX.Element {
  const { client, health } = props
  const { data, isError } = useInbox(client)
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1_000)
    return () => clearInterval(timer)
  }, [])

  if (data === undefined) return <p>{isError ? 'Couldn’t load the inbox' : 'Loading inbox…'}</p>
  const tabs = TABS.map((tab) => ({ tab, ...tabRows(data.pullRequests, tab) }))

  return (
    <div className="flex h-screen flex-col gap-2 p-4">
      <Tabs defaultValue={TABS[0]} className="flex-1 overflow-auto">
        <TabsList>
          {tabs.map(({ tab, open }) => (
            <TabsTrigger key={tab} value={tab}>
              {tab} {open.length}
            </TabsTrigger>
          ))}
        </TabsList>
        {tabs.map(({ tab, open, closed }) => (
          <TabsContent key={tab} value={tab}>
            {open.length === 0 && closed.length === 0 ? (
              <p className="p-4 text-muted-foreground">Nothing here</p>
            ) : (
              <InboxTable open={open} closed={closed} now={now} />
            )}
          </TabsContent>
        ))}
      </Tabs>
      <footer className="flex gap-2 text-sm text-muted-foreground">
        <span>{footerText(data.sync, now)}</span>·<span>GitHub: {health.github.login}</span>·
        <span>Database: schema v{health.db.schemaVersion}</span>
      </footer>
    </div>
  )
}
