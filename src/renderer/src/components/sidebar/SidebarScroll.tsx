import { useLayoutEffect, useRef, type ReactNode } from 'react'

interface SidebarScrollProps {
  view: string
  positions: Map<string, number>
  children: ReactNode
}

// Key the scroller by view so cleanup reads the old DOM before it is replaced.
export function SidebarScroll({ view, positions, children }: SidebarScrollProps) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const element = ref.current!
    element.scrollTop = positions.get(view) ?? 0
    return () => {
      positions.set(view, element.scrollTop)
    }
  }, [view, positions])
  return <div ref={ref} className="sidebar-scroll">{children}</div>
}
