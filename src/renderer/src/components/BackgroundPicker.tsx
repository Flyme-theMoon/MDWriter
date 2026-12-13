import { useEffect, useRef, useState } from 'react'
import { ImagePlus, RotateCcw, Wallpaper } from 'lucide-react'

// Store a single decoded-and-resized copy independently of document autosaves.
async function wallpaperStore(image?: Blob | null): Promise<Blob | null> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('mdwriter-appearance', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('images')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  try {
    return await new Promise<Blob | null>((resolve, reject) => {
      const tx = db.transaction('images', image === undefined ? 'readonly' : 'readwrite')
      const store = tx.objectStore('images')
      const read = image === undefined ? store.get('wallpaper') : null
      if (image === null) store.delete('wallpaper')
      else if (image) store.put(image, 'wallpaper')
      tx.oncomplete = () => resolve(read ? read.result ?? null : image ?? null)
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

async function prepareWallpaper(file: File): Promise<Blob> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    throw new Error('Unsupported image')
  }
  const bitmap = await createImageBitmap(file)
  try {
    const scale = Math.min(1, 3200 / Math.max(bitmap.width, bitmap.height))
    const canvas = new OffscreenCanvas(
      Math.max(1, Math.round(bitmap.width * scale)),
      Math.max(1, Math.round(bitmap.height * scale))
    )
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas unavailable')
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    return await canvas.convertToBlob({ type: 'image/webp', quality: 0.9 })
  } finally {
    bitmap.close()
  }
}

function useSlider(key: string, initial: number, min: number, max: number, onError: (message: string) => void) {
  const [value, setValue] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(key) ?? initial)
      return saved >= min && saved <= max ? saved : initial
    } catch {
      return initial
    }
  })

  function adjust(next: number): void {
    setValue(next)
    try {
      localStorage.setItem(key, String(next))
    } catch {
      onError('本次调整已生效，但无法保存背景偏好。')
    }
  }

  return { value, min, max, adjust, reset: () => adjust(initial) }
}

const systemBackgroundKey = 'mdwriter-macos-vibrancy'
const reducedTransparency = window.matchMedia('(prefers-reduced-transparency: reduce)')

export function useWallpaper() {
  const [image, setImage] = useState<Blob | null>(null)
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const isMac = window.mdwriter?.platform === 'darwin'
  const [reduceTransparency, setReduceTransparency] = useState(reducedTransparency.matches)
  useEffect(() => {
    const update = () => setReduceTransparency(reducedTransparency.matches)
    reducedTransparency.addEventListener('change', update)
    return () => reducedTransparency.removeEventListener('change', update)
  }, [])

  const [preferSystem, setPreferSystem] = useState(() => {
    if (!isMac) return false
    try {
      return localStorage.getItem(systemBackgroundKey) !== 'off'
    } catch {
      return true
    }
  })
  const systemBackground = preferSystem && !reduceTransparency
  const systemPanel = useSlider('mdwriter-macos-panel-opacity', 78, 50, 100, setError)
  const picture = useSlider('mdwriter-wallpaper-intensity', 35, 1, 100, setError)
  const blur = useSlider('mdwriter-wallpaper-blur', 12, 0, 40, setError)
  const panel = useSlider('mdwriter-panel-opacity', 65, 0, 100, setError)

  useEffect(() => {
    let cancelled = false
    wallpaperStore()
      .then((stored) => { if (!cancelled && stored instanceof Blob) setImage(stored) })
      .catch(() => { if (!cancelled) setError('背景读取失败，已使用默认底色。') })
      .finally(() => { if (!cancelled) setBusy(false) })
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    const src = image ? URL.createObjectURL(image) : ''
    setUrl(src)
    return () => { if (src) URL.revokeObjectURL(src) }
  }, [image])

  async function change(file: File | null, resetSettings = false): Promise<void> {
    setBusy(true)
    setError('')
    try {
      const next = file ? await prepareWallpaper(file) : null
      await wallpaperStore(next)
      setImage(next)
      if (resetSettings) {
        if (isMac) toggleSystemBackground(true)
        picture.reset()
        blur.reset()
        panel.reset()
        if (isMac) systemPanel.reset()
      }
    } catch {
      setError(file ? '无法应用图片，请选择有效的 JPG、PNG 或 WebP。' : '无法清除背景图片，请重试。')
    } finally {
      setBusy(false)
    }
  }

  function toggleSystemBackground(enabled: boolean): void {
    setPreferSystem(enabled)
    setError('')
    try {
      localStorage.setItem(systemBackgroundKey, enabled ? 'on' : 'off')
    } catch {
      setError('本次切换已生效，但无法保存背景偏好。')
    }
  }

  return {
    image, url, picture, blur,
    panel: systemBackground ? systemPanel : panel,
    change, reset: () => change(null, true), busy, error, systemBackground, reduceTransparency,
    toggleSystemBackground: isMac ? toggleSystemBackground : undefined
  }
}

function BackgroundSlider({ label, control, unit = '%', disabled }: {
  label: string
  control: ReturnType<typeof useSlider>
  unit?: '%' | 'px'
  disabled: boolean
}) {
  return (
    <label>
      <span>{label}</span>
      <output>{control.value}{unit}</output>
      <input
        aria-label={label}
        aria-valuetext={`${control.value}${unit}`}
        type="range"
        min={control.min}
        max={control.max}
        value={control.value}
        disabled={disabled}
        onChange={(event) => control.adjust(event.target.valueAsNumber)}
      />
    </label>
  )
}

export function BackgroundPicker({
  url, picture, blur, panel, change, reset, busy, error, systemBackground, reduceTransparency, toggleSystemBackground
}: ReturnType<typeof useWallpaper>) {
  const input = useRef<HTMLInputElement>(null)

  return (
    <>
      <button
        type="button"
        className="icon-button background-trigger"
        aria-label="窗口背景"
        data-tooltip="窗口背景"
        aria-haspopup="dialog"
        popoverTarget="background-picker"
      >
        <Wallpaper size={16} />
      </button>
      <div id="background-picker" popover="auto" role="dialog" aria-label="窗口背景" className="background-picker">
        <strong>窗口背景</strong>
        {toggleSystemBackground && (
          <label className="system-background-toggle">
            macOS 系统材质
            <input
              type="checkbox"
              role="switch"
              checked={systemBackground}
              disabled={busy || reduceTransparency}
              onChange={(event) => toggleSystemBackground(event.target.checked)}
            />
          </label>
        )}
        {toggleSystemBackground && reduceTransparency && (
          <small>系统已开启「降低透明度」，暂时停用系统材质。</small>
        )}
        <input
          ref={input}
          type="file"
          hidden
          accept="image/jpeg,image/png,image/webp"
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void change(file)
          }}
        />
        <div className="background-image-actions">
          <button type="button" disabled={busy} onClick={() => input.current?.click()}>
            <ImagePlus size={16} />{url ? '更换图片' : '选择本地图片'}
          </button>
          {url && (
            <button type="button" disabled={busy} onClick={() => void change(null)}>移除图片</button>
          )}
        </div>
        {url && (
          <>
            <BackgroundSlider label="图片不透明度" control={picture} disabled={busy} />
            <BackgroundSlider label="图片模糊程度" control={blur} unit="px" disabled={busy} />
          </>
        )}
        {(url || systemBackground) && !reduceTransparency && (
          <BackgroundSlider label="编辑面板不透明度" control={panel} disabled={busy} />
        )}
        <button type="button" disabled={busy} onClick={() => void reset()}>
          <RotateCcw size={15} />恢复默认设置
        </button>
        {error && <span role="alert">{error}</span>}
      </div>
    </>
  )
}
