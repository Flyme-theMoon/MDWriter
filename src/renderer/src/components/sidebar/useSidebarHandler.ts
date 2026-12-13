import { useCallback, useLayoutEffect, useRef } from 'react'

// Keep memoized rows stable while dispatching to the latest committed handlers.
export function useSidebarHandler<Args extends unknown[]>(handler: (...args: Args) => void) {
  const latest = useRef(handler)
  useLayoutEffect(() => { latest.current = handler })
  return useCallback((...args: Args) => latest.current(...args), [])
}
