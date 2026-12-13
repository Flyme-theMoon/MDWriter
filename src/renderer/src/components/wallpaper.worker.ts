// Pre-render the same centered cover crop as the unfiltered image. Mirror the
// crop edges so the blur kernel never pulls transparent pixels into the window.
export interface WallpaperRequest {
  image: Blob
  width: number
  height: number
  radius: number
  pixelRatio: number
}

function render(image: ImageBitmap, request: WallpaperRequest): ImageData {
  const { width, height, radius, pixelRatio } = request
  // Strong blurs need far fewer samples. Bound the intermediate canvases on 4K displays.
  const scale = Math.min(pixelRatio, 10 / radius, 3200 / Math.max(width, height))
  const w = Math.max(1, Math.round(width * scale))
  const h = Math.max(1, Math.round(height * scale))
  const sigma = radius * scale
  const pad = Math.min(Math.ceil(3 * sigma), w, h)
  const source = new OffscreenCanvas(w + 2 * pad, h + 2 * pad)
  const context = source.getContext('2d')!
  const zoom = Math.max(width / image.width, height / image.height)
  const sw = width / zoom
  const sh = height / zoom
  context.imageSmoothingQuality = 'high'
  context.drawImage(image, (image.width - sw) / 2, (image.height - sh) / 2, sw, sh, pad, pad, w, h)

  // Reflect left and right first, then the full rows including the corners.
  context.setTransform(-1, 0, 0, 1, source.width, 0)
  context.drawImage(source, pad, pad, pad, h, w + pad, pad, pad, h)
  context.drawImage(source, w, pad, pad, h, 0, pad, pad, h)
  context.setTransform(1, 0, 0, -1, 0, source.height)
  context.drawImage(source, 0, pad, source.width, pad, 0, h + pad, source.width, pad)
  context.drawImage(source, 0, h, source.width, pad, 0, 0, source.width, pad)

  const output = new OffscreenCanvas(w, h)
  const blurred = output.getContext('2d')!
  blurred.filter = `blur(${sigma}px)`
  blurred.drawImage(source, -pad, -pad)
  // Transfer pixels, not a GPU texture owned by this short-lived worker.
  return blurred.getImageData(0, 0, w, h)
}

self.onmessage = async ({ data }: MessageEvent<WallpaperRequest>) => {
  let image: ImageBitmap | undefined
  try {
    image = await createImageBitmap(data.image)
    const pixels = render(image, data)
    self.postMessage(pixels, { transfer: [pixels.data.buffer] })
  } catch {
    self.postMessage(null)
  } finally {
    image?.close()
  }
}
