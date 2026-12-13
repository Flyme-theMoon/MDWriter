import { useCallback, useRef, useState, type SetStateAction } from 'react'
import { fileUrlToPath, relativizeImagePaths, toFileUrl } from './markdown/imagePaths'

export interface EditorTab {
  id: string
  title: string
  content: string
  path: string | null
  dirty: boolean
}

// Keep the URL mapping so edits made while copying images survive a first save.
async function copyTempImages(content: string, path: string) {
  const directory = path.replace(/\\/g, '/').replace(/\/[^/]+$/, '')
  const urls = new Map<string, string>()
  const pattern = /(!\[[^\]]*\]\()(file:\/\/[^)\s]+)(?=(?:\s+["'][^"']*["']\s*)?\))/g
  for (const [, , url] of content.matchAll(pattern)) {
    const sourcePath = fileUrlToPath(url)
    if (urls.has(url) || sourcePath.startsWith(directory + '/')) continue
    const result = await window.mdwriter!.moveImageToDir({ sourcePath, targetDir: directory })
    if ('relativePath' in result) {
      urls.set(url, toFileUrl(directory + '/' + result.relativePath))
    }
  }
  return (text: string) => text.replace(pattern, (_, prefix, url) => prefix + (urls.get(url) ?? url))
}

export function useDocumentTabs(onFirstSave: () => Promise<void>) {
  const [tabs, renderTabs] = useState<EditorTab[]>([])
  const tabsRef = useRef(tabs)
  const writes = useRef(new Map<string, Promise<boolean>>())

  // IPC completions and queued saves can arrive before React's next commit.
  const setTabs = useCallback((update: SetStateAction<EditorTab[]>) => {
    const next = typeof update === 'function' ? update(tabsRef.current) : update
    tabsRef.current = next
    renderTabs(next)
  }, [])

  const findTab = (id: string) => tabsRef.current.find((item) => item.id === id)

  async function writeTab(id: string): Promise<boolean> {
    const tab = findTab(id)
    const api = window.mdwriter
    if (!tab || !api) return false

    const content = relativizeImagePaths(tab.content, tab.path)
    const result = await api.saveFile({ path: tab.path, content, defaultName: tab.title })
    const path = result.path
    if (result.canceled || !path) return false

    const migrate = tab.path ? null : await copyTempImages(content, path)
    const saved = migrate ? relativizeImagePaths(migrate(content), path) : content
    if (saved !== content) {
      const second = await api.saveFile({ path, content: saved, defaultName: tab.title })
      if (second.canceled || second.path !== path) return false
    }

    const latest = findTab(id)
    if (!latest || latest.path !== tab.path) return false
    const changed = latest.content !== tab.content
    const next = {
      ...latest,
      path,
      title: path.split(/[\\/]/).pop() ?? latest.title,
      content: changed ? (migrate?.(latest.content) ?? latest.content) : saved,
      dirty: changed
    }
    setTabs((current) => current.map((item) => item.id === id ? next : item))
    if (!tab.path) void onFirstSave()
    return true
  }

  async function saveTab(id: string): Promise<string | null> {
    // Serialize per document, including the save dialog and image migration.
    const previous = writes.current.get(id)
    const write = previous
      ? previous.then((ok) => ok && (!findTab(id)?.dirty || writeTab(id)))
      : writeTab(id)
    writes.current.set(id, write)
    try {
      if (!await write) return null
      const latest = findTab(id)
      return latest && !latest.dirty ? latest.path : null
    } catch (error) {
      console.error('Failed to save document', error)
      return null
    } finally {
      if (writes.current.get(id) === write) writes.current.delete(id)
    }
  }

  return { tabs, tabsRef, setTabs, saveTab }
}
