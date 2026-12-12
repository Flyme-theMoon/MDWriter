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

function useOpacity(key: string, initial: number, min: number, onError: (message: string) => void) {
  const [value, setValue] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(key) ?? initial)
      return saved >= min && saved <= 100 ? saved : initial
    } catch {
      return initial
    }
  })

  function adjust(next: number): void {
    setValue(next)
    try {
      localStorage.setItem(key, String(next))
    } catch {
      onError('本次调整已生效，但无法保存不透明度。')
    }
  }

  return { value, min, adjust, reset: () => adjust(initial) }
}

export function useWallpaper() {
  const [image, setImage] = useState<Blob | null>(null)
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const picture = useOpacity('mdwriter-wallpaper-intensity', 35, 1, setError)
  const panel = useOpacity('mdwriter-panel-opacity', 65, 0, setError)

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

  async function change(file: File | null): Promise<void> {
    setBusy(true)
    setError('')
    try {
      const next = file ? await prepareWallpaper(file) : null
      await wallpaperStore(next)
      setImage(next)
      if (!next) {
        picture.reset()
        panel.reset()
      }
    } catch {
      setError(file ? '无法应用图片，请选择有效的 JPG、PNG 或 WebP。' : '恢复失败，请重试。')
    } finally {
      setBusy(false)
    }
  }

  return { url, picture, panel, change, busy, error }
}

export function BackgroundPicker({ url, picture, panel, change, busy, error }: ReturnType<typeof useWallpaper>) {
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
        <button type="button" disabled={busy} onClick={() => input.current?.click()}>
          <ImagePlus size={16} />{url ? '更换图片' : '选择本地图片'}
        </button>
        {url && (
          <>
            {[
              { label: '图片不透明度', control: picture },
              { label: '编辑面板不透明度', control: panel }
            ].map(({ label, control }) => (
              <label key={label}>
                <span>{label}</span>
                <output>{control.value}%</output>
                <input
                  aria-label={label}
                  type="range"
                  min={control.min}
                  max="100"
                  value={control.value}
                  disabled={busy}
                  onChange={(event) => control.adjust(event.target.valueAsNumber)}
                />
              </label>
            ))}
            <button type="button" disabled={busy} onClick={() => void change(null)}>
              <RotateCcw size={15} />恢复默认底色
            </button>
          </>
        )}
        {error && <span role="alert">{error}</span>}
      </div>
    </>
  )
}
