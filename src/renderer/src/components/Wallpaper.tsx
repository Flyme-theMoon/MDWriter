import { memo, useEffect, useRef, useState } from 'react'
import type { WallpaperRequest } from './wallpaper.worker'

interface WallpaperProps {
  image: Blob
  url: string
  radius: number
  opacity: number
}

export const Wallpaper = memo(function Wallpaper({ image, url, radius, opacity }: WallpaperProps) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [failed, setFailed] = useState(false)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    const target = canvas.current
    if (!target || !radius || failed) {
      setReady(false)
      return
    }
    const context = target.getContext('2d')
    if (!context) {
      setFailed(true)
      return
    }

    let timer: number | undefined
    let worker: Worker | undefined
    function cancel() {
      window.clearTimeout(timer)
      if (worker) {
        worker.onmessage = worker.onerror = null
        worker.terminate()
      }
      worker = undefined
    }

    // Keep the previous bitmap on screen until its replacement is ready.
    const schedule = () => {
      cancel()
      timer = window.setTimeout(() => {
        const { innerWidth: width, innerHeight: height, devicePixelRatio: pixelRatio } = window
        if (!width || !height) return
        try {
          worker = new Worker(new URL('./wallpaper.worker.ts', import.meta.url), { type: 'module' })
          worker.onmessage = ({ data }: MessageEvent<ImageData | null>) => {
            cancel()
            if (!data) {
              setFailed(true)
              return
            }
            target.width = data.width
            target.height = data.height
            context.putImageData(data, 0, 0)
            setReady(true)
          }
          worker.onerror = () => setFailed(true)
          worker.postMessage({ image, width, height, radius, pixelRatio } satisfies WallpaperRequest)
        } catch {
          setFailed(true)
        }
      }, target.width ? 80 : 0)
    }
    schedule()
    window.addEventListener('resize', schedule)
    return () => {
      window.removeEventListener('resize', schedule)
      cancel()
    }
  }, [image, radius, failed])

  return (
    <div className="wallpaper-layer" style={{ opacity }} aria-hidden="true">
      {radius > 0 && !failed && (
        <canvas className="window-wallpaper" ref={canvas} width={0} height={0} hidden={!ready} />
      )}
      {(!radius || failed || !ready) && (
        <img
          className="window-wallpaper"
          alt=""
          src={url}
          style={radius ? { filter: `blur(${radius}px)` } : undefined}
          onError={(event) => { event.currentTarget.hidden = true }}
          onLoad={(event) => { event.currentTarget.hidden = false }}
        />
      )}
    </div>
  )
})
