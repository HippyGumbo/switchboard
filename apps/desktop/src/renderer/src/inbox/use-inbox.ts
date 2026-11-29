import { useEffect } from 'react'
import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import type { ApiClient } from '@sb/api-client'
import type { InboxResponse } from '@sb/api-contract'

export const INBOX_QUERY_KEY = ['inbox']

/** Reads the inbox through the client; an `inbox.changed` event from the engine refetches it. */
export function useInbox(client: ApiClient): UseQueryResult<InboxResponse> {
  const queryClient = useQueryClient()

  useEffect(
    () =>
      client.subscribe((e) => {
        if (e.type === 'inbox.changed') {
          void queryClient.invalidateQueries({ queryKey: INBOX_QUERY_KEY })
        }
      }),
    [client, queryClient]
  )

  return useQuery({ queryKey: INBOX_QUERY_KEY, queryFn: () => client.getInbox() })
}
