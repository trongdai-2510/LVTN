import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

// API emits CommonJS without esModuleInterop; sharp's require export is callable.
const sharp: typeof import('sharp').default = require('sharp');

const WATERMARK_LOGO_PATH = resolve(process.cwd(), 'assets', 'watermark-logo.png');
const IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

// Watermark = logo Song Thanh thật. Chỉnh kích thước / độ mờ / lề ở đây.
const WATERMARK_WIDTH_RATIO = 0.5; // bề rộng watermark ≈ 50% bề rộng ảnh
const WATERMARK_MAX_WIDTH = 420;
const WATERMARK_MIN_WIDTH = 150;
const WATERMARK_OPACITY = 0.55;
const WATERMARK_MARGIN_RATIO = 0.045;
const WATERMARK_MARGIN_MAX = 24;

let watermarkLogoCache: Buffer | null = null;

async function applyOpacity(pngBuffer: Buffer, opacity: number): Promise<Buffer> {
  const { data, info } = await sharp(pngBuffer)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  for (let index = 3; index < data.length; index += 4) {
    data[index] = Math.round(data[index] * opacity);
  }

  return sharp(data, {
    raw: { width: info.width, height: info.height, channels: 4 }
  })
    .png()
    .toBuffer();
}
async function getWatermarkLogo(): Promise<Buffer> {
  if (watermarkLogoCache) {
    return watermarkLogoCache;
  }

  const raw = await readFile(WATERMARK_LOGO_PATH);

  // Cắt viền trong suốt cho logo sát mép (nhìn lớn & cân hơn), rồi áp sẵn độ mờ.
  let trimmed: Buffer;
  try {
    trimmed = await sharp(raw).trim().ensureAlpha().png().toBuffer();
  } catch {
    trimmed = await sharp(raw).ensureAlpha().png().toBuffer();
  }

  watermarkLogoCache = await applyOpacity(trimmed, WATERMARK_OPACITY);
  return watermarkLogoCache;
}

export function isRasterImage(file: { mime_type: string; original_filename: string }): boolean {
  return IMAGE_MIME_TYPES.has(file.mime_type) ||
    (file.mime_type === 'application/octet-stream' && /\.webp$/i.test(file.original_filename));
}

type DisplayFormat = 'webp' | 'png' | 'jpeg';

export async function renderPublicImage(
  source: Buffer,
  format: DisplayFormat,
  watermark: boolean
): Promise<Buffer> {
  const image = sharp(source, { limitInputPixels: 25_000_000, failOn: 'error' });
  const meta = await image.metadata();
  if (!meta.width || !meta.height || !['jpeg', 'png', 'webp'].includes(meta.format)) {
    throw new Error('Invalid raster image');
  }

  const { width, height } = meta.autoOrient;
  const scale = Math.min(1, 1920 / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  image.rotate().resize(w, h, { fit: 'fill' });

  if (watermark) {
    const logo = await getWatermarkLogo();
    const margin = Math.min(Math.round(w * WATERMARK_MARGIN_RATIO), WATERMARK_MARGIN_MAX, Math.floor(h / 4));
    const logoWidth = Math.min(
      Math.max(WATERMARK_MIN_WIDTH, Math.round(w * WATERMARK_WIDTH_RATIO)),
      WATERMARK_MAX_WIDTH, w - 2 * margin
    );
    const { data, info } = await sharp(logo)
      .resize(logoWidth, h - 2 * margin, { fit: 'inside' })
      .png()
      .toBuffer({ resolveWithObject: true });
    image.composite([{ input: data, top: h - margin - info.height, left: w - margin - info.width }]);
  }

  // Sharp removes EXIF (including GPS coordinates) from the display copy.
  if (format === 'webp') return image.webp({ quality: 82 }).toBuffer();
  if (format === 'jpeg') return image.jpeg({ quality: 84 }).toBuffer();
  return image.png().toBuffer();
}

export function applyWatermark(imageBuffer: Buffer): Promise<Buffer> {
  return renderPublicImage(imageBuffer, 'png', true);
}
