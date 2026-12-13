import { useCallback, useEffect, useLayoutEffect, useState } from 'react'
import type { FileNode, OpenDirectoryResult } from '@shared/types/files'

export function useFolderExpansion(roots: OpenDirectoryResult[], createIn?: string) {
  const [expansion, setExpansion] = useState(() => new Map<string, boolean>())
  const onExpand = useCallback((path: string, expanded: boolean) => {
    setExpansion((current) => new Map(current).set(path, expanded))
  }, [])

  useLayoutEffect(() => {
    if (!createIn) return
    setExpansion((current) => {
      const next = new Map(current)
      for (const path of current.keys()) {
        if (createIn.startsWith(path + '/') || createIn.startsWith(path + '\\')) {
          next.set(path, true)
        }
      }
      next.set(createIn, true)
      return next
    })
  }, [createIn])

  // Only rescan paths when directory data changes, never while typing.
  useEffect(() => {
    setExpansion((current) => {
      if (!current.size) return current
      const next = new Map<string, boolean>()
      function visit(path: string, children?: FileNode[]) {
        if (current.has(path)) next.set(path, current.get(path)!)
        for (const child of children ?? []) {
          if (child.type === 'directory') visit(child.path, child.children)
        }
      }
      for (const root of roots) visit(root.path, root.tree)
      return current.size === next.size ? current : next
    })
  }, [roots])

  function moveFolder(from: string, to: string) {
    setExpansion((current) => {
      const next = new Map<string, boolean>()
      for (const [path, expanded] of current) {
        const moved = path === from || path.startsWith(from + '/') || path.startsWith(from + '\\')
        next.set(moved ? to + path.slice(from.length) : path, expanded)
      }
      return next
    })
  }

  return { expansion, onExpand, moveFolder }
}
