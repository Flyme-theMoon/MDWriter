import { memo, useMemo, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { useSidebarHandler } from './useSidebarHandler'
import { useScheduledMarkdown } from '../../markdown/useScheduledMarkdown'
import { extractOutline, buildOutlineTree, type OutlineHeading, type OutlineNode } from '../../markdown/outline'

export interface OutlineState {
  activeId: string | null
  collapsedIds: Set<string>
}

interface OutlineTreeProps {
  markdown: string
  initialState?: OutlineState
  onStateChange: (state: OutlineState) => void
  onSelect: (heading: OutlineHeading) => void
}

interface OutlineBranchProps {
  node: OutlineNode
  depth: number
  activeId: string | null
  collapsedIds: Set<string>
  onToggle: (id: string) => void
  onSelect: (heading: OutlineHeading) => void
}

const OutlineBranch = memo(function OutlineBranch({
  node,
  depth,
  activeId,
  collapsedIds,
  onToggle,
  onSelect
}: OutlineBranchProps) {
  const hasChildren = node.children.length > 0
  const isCollapsed = collapsedIds.has(node.id)

  return (
    <div className="outline-group">
      <div
        className={`outline-row${node.id === activeId ? ' active' : ''}`}
        style={{ paddingLeft: 8 + depth * 14 }}
      >
        {hasChildren ? (
          <button
            className="outline-toggle"
            type="button"
            aria-label={isCollapsed ? '展开标题' : '收起标题'}
            onClick={() => onToggle(node.id)}
          >
            <ChevronDown
              className={isCollapsed ? 'collapsed' : ''}
              size={13}
            />
          </button>
        ) : (
          <span className="outline-toggle-spacer" />
        )}
        <button
          className="outline-target"
          type="button"
          onClick={() => onSelect(node)}
        >
          <span className="outline-text">{node.text}</span>
        </button>
      </div>

      {hasChildren && !isCollapsed && (
        <div className="outline-children">
          {node.children.map((child) => (
            <OutlineBranch
              key={child.id}
              node={child}
              depth={depth + 1}
              activeId={activeId}
              collapsedIds={collapsedIds}
              onToggle={onToggle}
              onSelect={onSelect}
            />
          ))}
        </div>
      )}
    </div>
  )
})

export function OutlineTree({ markdown, initialState, onStateChange, onSelect }: OutlineTreeProps) {
  const { snapshot, flush } = useScheduledMarkdown(markdown, 80)
  const nodes = useMemo(() => buildOutlineTree(extractOutline(snapshot)), [snapshot])
  const [state, setState] = useState<OutlineState>(() =>
    initialState ?? { activeId: null, collapsedIds: new Set() }
  )
  const { activeId, collapsedIds } = state
  const update = (next: OutlineState): void => {
    setState(next)
    onStateChange(next)
  }

  const toggle = useSidebarHandler((id: string) => {
    const next = new Set(collapsedIds)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    update({ activeId, collapsedIds: next })
  })

  const select = useSidebarHandler((heading: OutlineHeading) => {
    if (snapshot !== markdown) {
      flush()
      const latest = extractOutline(markdown).find((item) => item.id === heading.id)
      if (!latest) return
      heading = latest
    }
    update({ activeId: heading.id, collapsedIds })
    onSelect(heading)
  })

  return (
    <div className="outline-tree" role="tree" aria-label="当前文档目录">
      {nodes.length === 0 ? (
        <div className="outline-empty">暂无标题</div>
      ) : (
        nodes.map((node) => (
          <OutlineBranch
            key={node.id}
            node={node}
            depth={0}
            activeId={activeId}
            collapsedIds={collapsedIds}
            onToggle={toggle}
            onSelect={onSelect}
          />
        ))
      )}
    </div>
  )
}
