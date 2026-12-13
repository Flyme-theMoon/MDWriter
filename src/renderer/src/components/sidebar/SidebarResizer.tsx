import { useLayoutEffect, useRef, type PointerEvent } from 'react'

interface Drag {
  pointerId: number
  startX: number
  width: number
  frame: number | null
  guideOnly: boolean
  shell: HTMLElement
  handle: HTMLElement
}

interface SidebarResizerProps {
  width: number
  longSplit: boolean
  onCommit: (width: number) => void
}

function clampWidth(value: number): number {
  return Math.min(420, Math.max(180, value))
}

function clearDrag(drag: Drag) {
  if (drag.frame !== null) cancelAnimationFrame(drag.frame)
  drag.shell.classList.remove('resizing-sidebar')
  drag.handle.classList.remove('active')
  drag.handle.style.removeProperty('transform')
}

export function SidebarResizer({ width, longSplit, onCommit }: SidebarResizerProps) {
  const current = useRef<Drag | null>(null)

  useLayoutEffect(() => () => {
    if (current.current) clearDrag(current.current)
    current.current = null
  }, [])

  function start(event: PointerEvent<HTMLDivElement>) {
    if (current.current || event.button !== 0) return
    const handle = event.currentTarget
    const shell = handle.parentElement!
    handle.setPointerCapture(event.pointerId)
    current.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      width,
      frame: null,
      guideOnly: longSplit || shell.getElementsByClassName('file-item').length > 500,
      shell,
      handle
    }
    shell.classList.add('resizing-sidebar')
    handle.classList.add('active')
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const drag = current.current
    if (!drag || drag.pointerId !== event.pointerId) return
    drag.width = clampWidth(width + event.clientX - drag.startX)
    if (drag.frame !== null) return
    drag.frame = requestAnimationFrame(() => {
      drag.frame = null
      if (drag.guideOnly) {
        drag.handle.style.transform = 'translateX(' + (drag.width - width) + 'px)'
      } else {
        drag.shell.style.setProperty('--sidebar-width', drag.width + 'px')
      }
    })
  }

  function finish(event: PointerEvent<HTMLDivElement>) {
    const drag = current.current
    if (!drag || drag.pointerId !== event.pointerId) return
    current.current = null
    clearDrag(drag)
    const next = event.type === 'pointerup'
      ? clampWidth(width + event.clientX - drag.startX)
      : width
    drag.shell.style.setProperty('--sidebar-width', next + 'px')
    if (next !== width) onCommit(next)
  }

  return (
    <div
      className="sidebar-resizer"
      role="separator"
      aria-orientation="vertical"
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={finish}
      onPointerCancel={finish}
      onLostPointerCapture={finish}
    />
  )
}
