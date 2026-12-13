import { app } from 'electron'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { AppState } from '../../shared/types/state'

function statePath(): string {
  return join(app.getPath('userData'), 'ui-state.json')
}

export async function loadAppState(): Promise<AppState | null> {
  try {
    const raw = await readFile(statePath(), 'utf8')
    const parsed = JSON.parse(raw) as AppState
    if (!parsed || !Array.isArray(parsed.tabs)) return null
    return parsed
  } catch {
    return null
  }
}

// Autosave and shutdown share the same temporary file. Preserve write order
// even if an earlier save fails.
let pendingSave = Promise.resolve()

export function saveAppState(state: AppState): Promise<void> {
  const write = pendingSave.then(() => writeAppState(state))
  pendingSave = write.catch(() => {})
  return write
}

async function writeAppState(state: AppState): Promise<void> {
  const target = statePath()
  await mkdir(dirname(target), { recursive: true })
  const temporary = `${target}.tmp`
  await writeFile(temporary, JSON.stringify(state), 'utf8')
  await rename(temporary, target)
}
