import { app, BrowserWindow, dialog, ipcMain, nativeTheme, shell } from 'electron'
import { basename, dirname, extname, join } from 'node:path'
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import type { AppState } from '../../shared/types/state'
import type {
  CutFilePayload,
  CreateDirectoryPayload,
  CreateFilePayload,
  CopyFilePayload,
  DeleteFilePayload,
  ExportPdfPayload,
  GeneratePdfBufferPayload,
  OpenExternalResult,
  RenameEntryPayload,
  SavePngPagePayload,
  SaveFilePayload,
  SearchDirectoryPayload
} from '../../shared/types/files'
import {
  copyFileToDirectory,
  createDirectory,
  createMarkdownFile,
  deleteFile,
  listDirectory,
  moveFileToDirectory,
  readTextFile,
  renameEntry,
  saveTextFile,
  searchDirectory
} from '../services/fileService'
import { exportPdf, generatePdfBuffer } from '../services/pdfService'
import { removeExportFiles, savePngPage } from '../services/pngExportService'
import { loadAppState, saveAppState } from '../services/appStateService'
import { openPdfPreview } from '../services/pdfPreviewService'
import { setWatchedWorkspaces } from '../services/workspaceWatcher'

let closeAllowed = false
let closePromptActive = false
let closePromptWindow: BrowserWindow | null = null
let mainWindow: BrowserWindow | null = null

// Only these protocols may leave the app. Everything else (notably file:// and
// custom URL schemes) is rejected so a crafted Markdown link cannot launch an
// arbitrary local program through the system handler.
const EXTERNAL_LINK_PROTOCOLS = new Set(['http:', 'https:', 'mailto:', 'tel:'])

function looksLikeImagesDirectory(directory: string): boolean {
  return basename(directory).toLowerCase() === 'images'
}

function promptClose(): void {
  if (closePromptActive || !closePromptWindow) return
  closePromptActive = true
  closePromptWindow.webContents.send('app:before-close')
}

export function installCloseGuard(window: BrowserWindow): void {
  mainWindow = window
  closePromptWindow = window
  window.on('close', (event) => {
    if (closeAllowed) return
    event.preventDefault()
    promptClose()
  })
  window.on('maximize', () => {
    window.webContents.send('window:maximize-changed', true)
  })
  window.on('unmaximize', () => {
    window.webContents.send('window:maximize-changed', false)
  })

  app.on('before-quit', (event) => {
    if (closeAllowed) return
    event.preventDefault()
    promptClose()
  })
}

export function registerIpcHandlers(): void {
  ipcMain.handle('app-state:load', async () => loadAppState())
  ipcMain.handle('app-state:save', async (_event, state: AppState) => {
    await saveAppState(state)
  })

  ipcMain.on('workspace:set-watched', (_event, paths: unknown) => {
    const safePaths = Array.isArray(paths)
      ? paths.filter((path): path is string => typeof path === 'string')
      : []

    setWatchedWorkspaces(safePaths, (path) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('workspace:changed', path)
      }
    })
  })

  ipcMain.handle('directory:open', async () => {
    const result = await dialog.showOpenDialog({
      title: '打开目录',
      properties: ['openDirectory']
    })

    if (result.canceled || result.filePaths.length === 0) {
      return null
    }

    const path = result.filePaths[0]
    return {
      path,
      name: basename(path),
      tree: await listDirectory(path)
    }
  })

  ipcMain.handle('directory:read', async (_event, path: string) => ({
    path,
    name: basename(path),
    tree: await listDirectory(path)
  }))

  ipcMain.handle(
    'directory:search',
    async (_event, payload: SearchDirectoryPayload) =>
      searchDirectory(payload.path, payload.query)
  )

  ipcMain.handle('file:read', async (_event, path: string) => ({
    path,
    content: await readTextFile(path)
  }))

  ipcMain.handle('file:save', async (_event, payload: SaveFilePayload) => {
    let path = payload.path

    if (!path) {
      const result = await dialog.showSaveDialog({
        title: '保存 Markdown',
        defaultPath: payload.defaultName ?? 'untitled.md',
        filters: [{ name: 'Markdown', extensions: ['md'] }]
      })

      if (result.canceled || !result.filePath) {
        return { canceled: true, path: null }
      }

      path = result.filePath
    }

    await saveTextFile(path, payload.content)
    return { canceled: false, path }
  })

  ipcMain.handle('image:get-temp-dir', async (): Promise<string> => {
    const tempDir = join(app.getPath('temp'), 'mdwriter-images', randomUUID())
    await mkdir(tempDir, { recursive: true })
    return tempDir
  })

  ipcMain.handle(
    'image:read-data-url',
    async (_event, filePath: unknown): Promise<string | null> => {
      // Renderer fallback for local images that cannot be loaded as file://.
      try {
        const targetPath = String(filePath)
        const buffer = await readFile(targetPath)
        const extension = extname(targetPath).toLowerCase()
        const mime =
          extension === '.jpg' || extension === '.jpeg'
            ? 'image/jpeg'
            : extension === '.gif'
              ? 'image/gif'
              : extension === '.webp'
                ? 'image/webp'
                : extension === '.avif'
                  ? 'image/avif'
                  : extension === '.bmp'
                    ? 'image/bmp'
                    : extension === '.ico'
                      ? 'image/x-icon'
                      : extension === '.tif' || extension === '.tiff'
                        ? 'image/tiff'
                        : extension === '.svg'
                          ? 'image/svg+xml'
                          : 'image/png'
        return `data:${mime};base64,${buffer.toString('base64')}`
      } catch {
        return null
      }
    }
  )

  ipcMain.handle(
    'image:save',
    async (
      _event,
      payload: { buffer: ArrayBuffer; fileName: string; fileDir: string }
    ): Promise<{ relativePath: string } | { error: string }> => {
      try {
        // Check if images/ subdirectory exists
        let hasImagesDir = false
        if (!looksLikeImagesDirectory(payload.fileDir)) {
          try {
            const st = await stat(join(payload.fileDir, 'images'))
            hasImagesDir = st.isDirectory()
          } catch {
            hasImagesDir = false
          }
        }

        const targetDir = hasImagesDir
          ? join(payload.fileDir, 'images')
          : payload.fileDir

        // Avoid filename collisions: append timestamp + random suffix
        const ext = payload.fileName.includes('.')
          ? payload.fileName.slice(payload.fileName.lastIndexOf('.'))
          : '.png'
        const baseName = payload.fileName.includes('.')
          ? payload.fileName.slice(0, payload.fileName.lastIndexOf('.'))
          : payload.fileName
        const timestamp = Date.now().toString(36)
        const random = Math.random().toString(36).slice(2, 6)
        const safeFileName = `${baseName}-${timestamp}-${random}${ext}`

        const targetPath = join(targetDir, safeFileName)
        await writeFile(targetPath, Buffer.from(payload.buffer))

        return { relativePath: hasImagesDir ? `images/${safeFileName}` : safeFileName }
      } catch (err: any) {
        console.error('[image:save] Error:', err)
        return { error: err?.message ?? String(err) }
      }
    }
  )

  ipcMain.handle(
    'image:move-to-dir',
    async (
      _event,
      payload: { sourcePath: string; targetDir: string }
    ): Promise<{ relativePath: string } | { error: string }> => {
      try {
        // Check if images/ subdirectory exists in targetDir
        let hasImagesDir = false
        if (!looksLikeImagesDirectory(payload.targetDir)) {
          try {
            const st = await stat(join(payload.targetDir, 'images'))
            hasImagesDir = st.isDirectory()
          } catch {
            hasImagesDir = false
          }
        }

        const targetDir = hasImagesDir
          ? join(payload.targetDir, 'images')
          : payload.targetDir

        const sourceExt = extname(payload.sourcePath) || '.png'
        const baseName = basename(payload.sourcePath, sourceExt)
        const timestamp = Date.now().toString(36)
        const random = Math.random().toString(36).slice(2, 6)
        const safeFileName = `${baseName}-${timestamp}-${random}${sourceExt}`

        const targetPath = join(targetDir, safeFileName)
        await copyFile(payload.sourcePath, targetPath)

        return { relativePath: hasImagesDir ? `images/${safeFileName}` : safeFileName }
      } catch (err: any) {
        return { error: err?.message ?? String(err) }
      }
    }
  )

  ipcMain.handle('file:create', async (_event, payload: CreateFilePayload) => ({
    path: await createMarkdownFile(
      payload.directoryPath,
      payload.name,
      payload.content
    )
  }))

  ipcMain.handle('directory:create', async (_event, payload: CreateDirectoryPayload) => ({
    path: await createDirectory(payload.directoryPath, payload.name)
  }))

  ipcMain.handle('file:copy', async (_event, payload: CopyFilePayload) => ({
    path: await copyFileToDirectory(
      payload.sourcePath,
      payload.destinationDirectory
    )
  }))

  ipcMain.handle('file:cut', async (_event, payload: CutFilePayload) => ({
    path: await moveFileToDirectory(
      payload.sourcePath,
      payload.destinationDirectory
    )
  }))

  ipcMain.handle(
    'file:rename',
    async (_event, payload: RenameEntryPayload) =>
      renameEntry(payload.sourcePath, payload.name)
  )

  ipcMain.handle('file:delete', async (_event, payload: DeleteFilePayload) => {
    await deleteFile(payload.path)
    return { deleted: true }
  })

  ipcMain.handle('file:open', async (_event, filePath: string) => {
    if (filePath.toLowerCase().endsWith('.pdf')) {
      const preview = await openPdfPreview(filePath)
      if (!preview.error) return preview

      const fallbackError = await shell.openPath(filePath)
      return { error: fallbackError || null }
    }

    const error = await shell.openPath(filePath)
    return { error: error || null }
  })

  // Open a Markdown link in the system browser/mail client instead of letting
  // the renderer window navigate away from the app.
  ipcMain.handle(
    'shell:open-external',
    async (_event, url: unknown): Promise<OpenExternalResult> => {
      if (typeof url !== 'string' || url.trim() === '') {
        return { error: 'invalid-url' }
      }

      let parsed: URL
      try {
        parsed = new URL(url)
      } catch {
        return { error: 'invalid-url' }
      }

      if (!EXTERNAL_LINK_PROTOCOLS.has(parsed.protocol)) {
        return { error: `unsupported-protocol:${parsed.protocol}` }
      }

      try {
        await shell.openExternal(parsed.toString())
        return { error: null }
      } catch (error) {
        return { error: error instanceof Error ? error.message : String(error) }
      }
    }
  )

  ipcMain.handle('export:pdf', async (_event, payload: ExportPdfPayload) =>
    exportPdf(payload.html, payload.defaultName, payload.targetPath)
  )

  ipcMain.handle(
    'export:pdf-buffer',
    async (_event, payload: GeneratePdfBufferPayload) => ({
      pdf: await generatePdfBuffer(payload.html)
    })
  )

  ipcMain.handle(
    'png:save-page',
    async (_event, payload: SavePngPagePayload) =>
      savePngPage(payload)
  )

  ipcMain.handle('png:remove-files', async (_event, paths: string[]) => {
    await removeExportFiles(paths)
  })

  ipcMain.on('app:close-confirmed', () => {
    closeAllowed = true
    closePromptActive = false
    app.quit()
  })

  ipcMain.on('app:close-canceled', () => {
    closePromptActive = false
  })

  if (process.platform === 'darwin') {
    ipcMain.on('window:material', (event, theme: unknown) => {
      if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return
      if (theme !== 'light' && theme !== 'dark' && theme !== 'off') return

      // Match AppKit to the editor theme only while its material is visible.
      nativeTheme.themeSource = theme === 'off' ? 'system' : theme
      mainWindow.setVibrancy(theme === 'off' ? null : 'sidebar')
    })
  }

  ipcMain.on('window:minimize', () => {
    BrowserWindow.getAllWindows()[0]?.minimize()
  })

  ipcMain.on('window:maximize', () => {
    const win = BrowserWindow.getAllWindows()[0]
    if (!win) return
    win.isMaximized() ? win.unmaximize() : win.maximize()
  })

  ipcMain.on('window:close', () => {
    BrowserWindow.getAllWindows()[0]?.close()
  })
}
