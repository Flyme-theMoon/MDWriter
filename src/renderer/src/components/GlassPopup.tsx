import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type CSSProperties
} from 'react'

const maps = new Map<string, string>()
const maxOffset = 8

function refractionMap(width: number, height: number, radius: number): string | undefined {
  const key = `${width}x${height}:${radius}`
  const cached = maps.get(key)
  if (cached) return cached

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) return
  const image = context.createImageData(width, height)
  const halfWidth = width / 2
  const halfHeight = height / 2
  const zoom = Math.min(0.045, 1.5 / Math.max(halfWidth, halfHeight))

  // Use one continuous sampling field. A slight magnification spans the
  // entire surface, with extra curvature along the rounded rectangle.
  for (let y = 0; y < height; y++) {
    const py = halfHeight - (y + 0.5)
    const dy = Math.sign(py) * Math.max(0, Math.abs(py) - (halfHeight - radius))
    for (let x = 0; x < width; x++) {
      const px = halfWidth - (x + 0.5)
      const dx = Math.sign(px) * Math.max(0, Math.abs(px) - (halfWidth - radius))
      const t = Math.min(1, Math.sqrt(dx * dx + dy * dy) / radius)
      // Ease into the curve and return to the underlying image at the lip.
      const bend = 0.7 * t * (1 - t ** 5)
      const i = (y * width + x) * 4
      image.data[i] = 127.5 + (px * zoom + dx * bend) * 127.5 / maxOffset
      image.data[i + 1] = 127.5 + (py * zoom + dy * bend) * 127.5 / maxOffset
      image.data[i + 3] = 255
    }
  }
  context.putImageData(image, 0, 0)
  const url = canvas.toDataURL()
  if (maps.size >= 8) maps.delete(maps.keys().next().value!)
  maps.set(key, url)
  return url
}

export function GlassPopup({ children, style, ...props }: ComponentPropsWithoutRef<'div'>) {
  const popup = useRef<HTMLDivElement>(null)
  const id = useId()
  const [map, setMap] = useState<string>()

  useLayoutEffect(() => {
    const element = popup.current
    if (!element) return
    const update = (): void => {
      const { offsetWidth: width, offsetHeight: height } = element
      const corner = parseFloat(getComputedStyle(element).borderTopLeftRadius)
      const radius = Math.min(corner, width / 2, height / 2)
      setMap(radius > 0 ? refractionMap(width, height, radius) : undefined)
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(element, { box: 'border-box' })
    return () => observer.disconnect()
  }, [])

  return (
    <div
      {...props}
      ref={popup}
      data-lens={map ? '' : undefined}
      style={{ ...style, '--lens-filter': `url("#${id}")` } as CSSProperties}
    >
      {map && (
        <svg width="0" height="0" aria-hidden="true" style={{ position: 'absolute' }}>
          <defs>
            <filter id={id} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
              <feImage href={map} preserveAspectRatio="none" result="lens" />
              <feDisplacementMap
                in="SourceGraphic"
                in2="lens"
                scale={maxOffset * 2}
                xChannelSelector="R"
                yChannelSelector="G"
              />
            </filter>
          </defs>
        </svg>
      )}
      {children}
    </div>
  )
}
