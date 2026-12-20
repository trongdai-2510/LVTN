// API emits CommonJS without esModuleInterop; sharp's require export is callable.
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
const sharp: typeof import('sharp').default = require('sharp');

export async function isWebpImage(source: string | Buffer): Promise<boolean> {
  try {
    const { format } = await sharp(source).metadata();
    return format === 'webp';
  } catch {
    return false;
  }
}

const rasterFormats: Record<string, string> = {
  '.jpg': 'jpeg', '.jpeg': 'jpeg', '.png': 'png', '.webp': 'webp'
};

export async function validateRasterImage(buffer: Buffer, extension: string): Promise<void> {
  const expectedFormat = rasterFormats[extension.toLowerCase()];
  if (!expectedFormat) return;
  try {
    const image = sharp(buffer, { limitInputPixels: 25_000_000, failOn: 'error' });
    const metadata = await image.metadata();
    if (metadata.format !== expectedFormat || !metadata.width || !metadata.height) {
      throw new AppError({
        code: ErrorCodes.VALIDATION_ERROR,
        message: 'Nội dung ảnh không khớp với định dạng đã chọn.',
        statusCode: 400,
        details: { field: 'file' }
      });
    }
    // Decode pixel data as well as the header, without replacing the upload.
    await image.resize(1, 1).raw().toBuffer();
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError({
      code: ErrorCodes.VALIDATION_ERROR,
      message: 'Không đọc được ảnh hoặc ảnh vượt giới hạn 25 triệu điểm ảnh. Hãy chọn ảnh JPG, PNG hoặc WebP hợp lệ.',
      statusCode: 400,
      details: { field: 'file' }
    });
  }
}
