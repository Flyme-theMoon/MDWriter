// Run after npm run build with node scripts/verify-p0.cjs.
// Real preload and renderer, isolated Electron profile and in-memory file IPC.
const { app, BrowserWindow, ipcMain } = require('electron')
const assert = require('node:assert/strict')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')

if (!process.versions.electron) {
  const { spawnSync } = require('node:child_process')
  const profile = mkdtempSync(join(tmpdir(), 'mdwriter-test-'))
  try {
    const result = spawnSync(require('electron'), [__filename, profile], {
      stdio: 'inherit', timeout: 60000
    })
    if (result.error) throw result.error
    process.exitCode = result.status ?? 1
  } finally {
    rmSync(profile, { recursive: true, force: true, maxRetries: 3 })
  }
  return
}
app.setPath('userData', process.argv[2])
const out = join(__dirname, '../out')
const root = '/test'
const files = Array.from({ length: 1200 }, (_, i) => ({
  path: root + '/' + i + '.md', name: i + '.md', type: 'file'
}))
const folder = { name: 'notes', path: '/test/notes', type: 'directory', children: [
  { path: '/test/notes/a.md', name: 'a.md', type: 'file' }
] }
const long = '# Long\n\n' + ('## Subheading\n\n' + 'hello world '.repeat(98) + '\n\n').repeat(120)
let state = {
  version: 1, workspaces: [root], activeTabId: '1', sidebarWidth: 220,
  editorMode: 'split', dark: false,
  tabs: [
    { id: '1', title: 'long.md', path: '/test/long.md', dirty: true, content: long },
    { id: '2', title: 'short.md', path: '/test/short.md', dirty: true, content: '# Short\n\n## Subheading' },
    { id: '3', title: 'draft.md', path: null, dirty: true, content: '# Draft\n\n![pic](file:///tmp/test.png)' }
  ]
}
const saves = []
let hold = null
let confirmed = false
let canceled = false
ipcMain.handle('app-state:load', () => state)
ipcMain.handle('app-state:save', (_, next) => { state = next })
ipcMain.handle('directory:read', () => ({ path: root, name: 'test', tree: [folder, ...files] }))
ipcMain.handle('file:rename', (_, { sourcePath, name }) => {
  assert.equal(sourcePath, folder.path)
  folder.name = name
  folder.path = root + '/' + name
  folder.children[0].path = folder.path + '/a.md'
  return { path: folder.path, name }
})
ipcMain.handle('image:read-data-url', () => null)
ipcMain.handle('image:move-to-dir', () => ({ relativePath: 'images/copy.png' }))
ipcMain.handle('file:save', async (_, payload) => {
  saves.push(payload)
  if (hold) await hold.promise
  return { canceled: false, path: payload.path ?? '/test/new.md' }
})
ipcMain.on('app:close-canceled', () => { canceled = true })
ipcMain.on('app:close-confirmed', () => { confirmed = true })

async function until(check, message) {
  for (let i = 0; i < 200; i++) {
    if (await check()) return
    await wait(25)
  }
  throw Error('Timed out: ' + message)
}

async function run() {
  const win = new BrowserWindow({
    width: 1280, height: 820, show: false,
    webPreferences: {
      preload: join(out, 'preload/index.js'), contextIsolation: true,
      nodeIntegration: false, sandbox: false, backgroundThrottling: false
    }
  })
  const web = win.webContents
  web.on('console-message', (_, details) => {
    if (details.level === 'error') console.error(details.message)
  })
  const js = code => web.executeJavaScript(code)
  const click = selector => js(`document.querySelector('${selector}').click()`)
  const ready = expr => until(() => js(expr), expr)
  const tab = async index => {
    await js(`document.querySelectorAll('.tab')[${index}].click()`)
    await ready(`document.querySelectorAll('.tab')[${index}].classList.contains('active')`)
  }
  const type = async text => {
    await js("document.querySelector('.cm-content').focus()")
    await web.insertText(text)
    await ready(`document.querySelector('.cm-content').innerText.includes('${text}')`)
  }

  await win.loadFile(join(out, 'renderer/index.html'))
  await ready("!!document.querySelector('.markdown-preview h1') && !!document.querySelector('.cm-content')")
  await click('.mode-button:first-child')
  await ready("!document.querySelector('.markdown-preview')")
  await click('.sidebar-mode-button:last-child')
  await js("document.querySelectorAll('.outline-target')[1].click()")
  await ready("document.querySelector('.cm-activeLine').innerText.includes('Subheading')")
  await click('.sidebar-mode-button:first-child')
  await click('.mode-button:nth-child(2)')
  await ready("!!document.querySelector('.markdown-preview h1')")
  console.log('PASS source outline navigation and mode switch')

  await click('[title="notes"]')
  await ready("!!document.querySelector('[title=\"a.md\"]')")
  await js("document.querySelector('.sidebar-scroll').scrollTop = 400")
  for (const [leave, back] of [
    ['.sidebar-collapse-button', '.sidebar-expand-button'],
    ['.sidebar-mode-button:last-child', '.sidebar-mode-button:first-child'],
    ['[aria-label="全局搜索"]', '.global-search-back']
  ]) {
    await click(leave)
    await ready(`!!document.querySelector('${back}')`)
    await click(back)
    await ready("!!document.querySelector('[title=\"a.md\"]')")
    assert.equal(await js("document.querySelector('.sidebar-scroll').scrollTop"), 400)
  }
  await click('.sidebar-mode-button:last-child')
  await click('.outline-toggle')
  await tab(1)
  await ready("!!document.querySelector('.outline-children')")
  await tab(0)
  await ready("!!document.querySelector('.outline-toggle .collapsed')")
  await click('.sidebar-mode-button:first-child')
  await js(`document.querySelector('[title="notes"]').dispatchEvent(
    new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
  )`)
  await ready("!!document.querySelector('.file-context-menu')")
  await js(`Array.from(document.querySelectorAll('.file-context-item'))
    .find(item => item.innerText === '重命名').click()`)
  await ready("!!document.querySelector('.rename-entry-row input')")
  await web.insertText('renamed')
  await js(`document.querySelector('.rename-entry-row input').dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
  )`)
  await ready(`!!document.querySelector('[title="renamed"]') && !!document.querySelector('[title="a.md"]')`)
  await click('[title="renamed"]')
  await click('[aria-label="新建 Markdown 文件"]')
  await ready(`!!document.querySelector('.new-entry-row') && !!document.querySelector('[title="a.md"]')`)
  await js(`document.querySelector('.new-entry-row input').dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
  )`)
  await ready("!document.querySelector('.new-entry-row')")
  console.log('PASS folders, rename, new file, sidebar scroll and per-tab outlines')

  const pointer = (type, x) => web.sendInputEvent({
    type, x, y: 300, button: 'left', clickCount: 1,
    modifiers: type === 'mouseMove' ? ['leftButtonDown'] : []
  })
  const width = () => js("parseFloat(document.querySelector('.app-shell').style.getPropertyValue('--sidebar-width'))")
  pointer('mouseDown', 223)
  await ready("!!document.querySelector('.resizing-sidebar')")
  pointer('mouseMove', 323)
  await ready("!!document.querySelector('.sidebar-resizer').style.transform")
  assert.equal(await width(), 220)
  pointer('mouseUp', 323)
  await until(async () => await width() === 320, 'release guide')
  await until(() => state.sidebarWidth === 320, 'persist sidebar width')
  console.log('PASS drag guide and persisted width')

  await js(`window.updates = 0
    new MutationObserver(() => window.updates++).observe(document.querySelector('.markdown-preview'), {childList:true})`)
  for (let i = 0; i < 8; i++) await type('x')
  await ready("document.querySelector('.markdown-preview').innerText.includes('xxxxxxxx')")
  assert.ok(await js('window.updates < 8'))
  const count = await js('window.updates')
  for (let i = 0; i < 11; i++) {
    await type('z')
    await wait(55)
  }
  assert.ok(await js('window.updates') > count, 'preview should publish while still typing')
  await type('y')
  await tab(1)
  await wait(550)
  assert.equal(await js("document.querySelector('.markdown-preview h1').innerText"), 'Short')
  console.log('PASS preview coalescing and tab switch')

  await click('[title="test"]')
  await ready("document.querySelectorAll('.file-item').length === 1")
  pointer('mouseDown', 323)
  await ready("!!document.querySelector('.resizing-sidebar')")
  pointer('mouseMove', 500)
  await until(async () => await width() === 420, 'live resize and upper bound')
  await js(`document.querySelector('.sidebar-resizer').dispatchEvent(
    new PointerEvent('pointercancel', { pointerId: 1, bubbles: true })
  )`)
  await until(async () => await width() === 320, 'cancel drag')
  pointer('mouseUp', 500)
  await ready("!document.querySelector('.resizing-sidebar')")
  console.log('PASS live resize and cancel')

  const save = () => click('[aria-label="保存"]')
  hold = Promise.withResolvers()
  await save()
  await until(() => saves.length === 1, 'first save')
  await type('edit1')
  hold.resolve()
  hold = null
  await wait(100)
  assert.ok(await js("!!document.querySelector('.tab.active .tab-dirty-dot') && document.querySelector('.cm-content').innerText.includes('edit1')"))
  hold = Promise.withResolvers()
  await save()
  await until(() => saves.length === 2, 'second save')
  await type('edit2')
  await save()
  await wait(100)
  assert.equal(saves.length, 2)
  hold.resolve()
  hold = null
  await ready("!document.querySelector('.tab.active .tab-dirty-dot')")
  assert.match(saves[2].content, /edit2/)
  console.log('PASS edits during IPC and serialized saves')

  await tab(2)
  hold = Promise.withResolvers()
  await save()
  await until(() => saves.length === 4, 'first save of draft')
  await type('draftedit')
  hold.resolve()
  hold = null
  await ready("document.querySelector('.tab.active').innerText.includes('new.md')")
  assert.ok(await js("!!document.querySelector('.tab.active .tab-dirty-dot')"))
  await save()
  await ready("!document.querySelector('.tab.active .tab-dirty-dot')")
  assert.match(saves.at(-1).content, /draftedit/)
  assert.match(saves.at(-1).content, /images\/copy.png/)
  assert.equal(saves.filter(s => !s.path).length, 1)
  console.log('PASS first save, image migration and newer draft')

  await type('closing')
  await click('.tab.active .tab-close')
  hold = Promise.withResolvers()
  await click('.dialog-button.primary')
  await until(() => saves.at(-1).content.includes('closing'), 'save and close')
  await type('newer')
  hold.resolve()
  hold = null
  await wait(100)
  assert.equal(await js("document.querySelectorAll('.tab').length"), 3)
  await click('.dialog-button.primary')
  await ready("document.querySelectorAll('.tab').length === 2")
  assert.match(saves.at(-1).content, /newer/)
  await tab(0)
  web.send('app:before-close')
  await ready("!!document.querySelector('.app-close-list')")
  hold = Promise.withResolvers()
  await click('.dialog-button.primary')
  await until(() => saves.at(-1).path === '/test/long.md', 'save all started')
  await type('lastedit')
  hold.resolve()
  hold = null
  await until(() => canceled, 'block exit after new edits')
  assert.equal(confirmed, false)
  await click('.dialog-button.primary')
  await until(() => confirmed, 'confirm close')
  assert.ok(state.tabs.every(tab => !tab.dirty))
  assert.match(saves.at(-1).content, /xxxxxxxxz+y/)
  assert.match(saves.at(-1).content, /lastedit/)
  console.log('PASS tab close and application save-all')

  // Approach a long block from below, before CodeMirror has measured its rows.
  const code = [1, 153, 3, 14].map(lines =>
    '~~~sql\n' + 'SELECT 1;\n'.repeat(lines) + '~~~'
  ).join('\n\n')
  const spacer = 'Paragraph.\n\n'.repeat(45)
  state = {
    ...state, workspaces: [], editorMode: 'preview', activeTabId: '1',
    tabs: [{ id: '1', title: 'scroll.md', path: null, dirty: true,
      content: spacer + code + '\n\n' + spacer }]
  }
  // A solid color reveals transparent edges, lost textures and stale frames.
  await js(`(async () => {
    const tile = new OffscreenCanvas(20, 20)
    const ctx = tile.getContext('2d')
    ctx.fillStyle = '#326496'
    ctx.fillRect(0, 0, 20, 20)
    const blob = await tile.convertToBlob()
    const req = indexedDB.open('mdwriter-appearance', 1)
    await new Promise(resolve => req.onsuccess = resolve)
    const tx = req.result.transaction('images', 'readwrite')
    tx.objectStore('images').put(blob, 'wallpaper')
    await new Promise(resolve => tx.oncomplete = resolve)
    req.result.close()
    localStorage.setItem('mdwriter-wallpaper-blur', '20')
  })()`)
  await win.loadFile(join(out, 'renderer/index.html'))
  await ready("document.querySelectorAll('.milkdown-code-block-placeholder').length === 4")
  await ready("document.querySelector('canvas.window-wallpaper:not([hidden])')?.width > 0")
  await js(`window.wallpaper = document.querySelector('canvas.window-wallpaper')
    window.wallpaperChanges = 0
    new MutationObserver(() => window.wallpaperChanges++).observe(wallpaper, { attributes: true })`)
  const drift = await js(`(async () => {
    await document.fonts.ready
    const host = document.querySelector('.milkdown-host')
    const blocks = Array.from(host.querySelectorAll('.milkdown-code-block'))
    const heights = blocks.map(b => b.getBoundingClientRect().height)
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
    let max = 0
    for (const block of blocks.slice().reverse()) {
      host.scrollTop += block.getBoundingClientRect().bottom - host.getBoundingClientRect().top - 80
      for (let i = 0; i < 10; i++) {
        await frame()
        blocks.forEach((b, index) => {
          max = Math.max(max, Math.abs(b.getBoundingClientRect().height - heights[index]))
        })
      }
      if (!block.querySelector('.cm-editor')) throw Error('Code block did not mount')
    }
    return max
  })()`)
  assert.ok(drift <= 1, 'Unexpected code block height change: ' + drift + 'px')
  console.log('PASS code block scroll stability, max height change:', drift, 'px')
  assert.equal(await js('wallpaper.isConnected && wallpaperChanges === 0'), true)
  assert.equal(await js("getComputedStyle(wallpaper.parentElement, '::after').backdropFilter"), 'none')
  win.setSize(1150, 760)
  await ready('wallpaperChanges > 0')
  const edge = await js("Array.from(wallpaper.getContext('2d').getImageData(0, 0, 1, 1).data)")
  assert.ok(edge.every((channel, i) => Math.abs(channel - [50, 100, 150, 255][i]) <= 2))
  console.log('PASS stationary wallpaper, mirrored blur edges and window resize')
  win.destroy()
}

app.whenReady().then(run).then(() => app.exit(0), error => {
  console.error(error)
  app.exit(1)
})
