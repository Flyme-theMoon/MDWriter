import { useLayoutEffect, useRef, useState } from 'react'

// Estimate cost from string length without encoding the entire document per key.
function delayFor(length: number): number {
  if (length < 20 * 1024) return 25
  if (length < 100 * 1024) return 80
  if (length < 500 * 1024) return 150
  return 250
}

// Mount once per document. The editor, saves and exports always use the live text.
export function useScheduledMarkdown(text: string, minimumDelay = 0) {
  const [snapshot, setSnapshot] = useState(text)
  const pendingSince = useRef<number | null>(null)
  const delay = Math.max(minimumDelay, delayFor(text.length))
  useLayoutEffect(() => {
    if (text === snapshot) {
      pendingSince.current = null
      return
    }
    const now = performance.now()
    pendingSince.current ??= now
    const remaining = 500 - (now - pendingSince.current)
    const publish = () => {
      pendingSince.current = null
      setSnapshot(text)
    }
    if (remaining <= 0) return publish()
    const timer = window.setTimeout(publish, Math.min(delay, remaining))
    return () => window.clearTimeout(timer)
  }, [text, snapshot, delay])

  return { snapshot, flush: () => setSnapshot(text) }
}
