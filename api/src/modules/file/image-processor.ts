// API emits CommonJS without esModuleInterop; sharp's require export is callable.
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
const sharp: typeof import('sharp').default = require('sharp');

/**
 * Các extension ảnh có thể xử lý (resize, convert sang WebP, strip EXIF).
 * SVG bỏ qua vì là vector, không cần optimize.
 */
const PROCESSABLE_IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

/**
 * Kích thước tối đa cho cạnh dài nhất của ảnh (px).
 * Ảnh lớn hơn sẽ được resize xuống.
 */
const MAX_IMAGE_DIMENSION = 1920;

/**
 * Chất lượng WebP (0-100). 80 là balance tốt giữa quality và dung lượng.
 */
const WEBP_QUALITY = 80;

export interface ProcessedImage {
  buffer: Buffer;
  extension: '.webp';
  mimeType: 'image/webp';
}

/**
 * Kiểm tra extension có thuộc loại ảnh có thể xử lý không.
 * SVG, PDF, DOCX, ... trả về false.
 */
export function isProcessableImage(extension: string): boolean {
  return PROCESSABLE_IMAGE_EXTENSIONS.has(extension.toLowerCase());
}

/**
 * Xử lý ảnh:
 * 1. Strip EXIF (xóa GPS coordinates, metadata) — sharp mặc định strip
 * 2. Resize về tối đa MAX_IMAGE_DIMENSION px ở cạnh dài nhất (chỉ khi cần)
 * 3. Convert sang WebP với quality WEBP_QUALITY
 *
 * Non-raster formats return null. Invalid raster content is rejected before
 * persistence; falling back to the original bytes would bypass validation.
 */
export async function processImageBuffer(
  buffer: Buffer,
  extension: string
): Promise<ProcessedImage | null> {
  if (!isProcessableImage(extension)) {
    return null;
  }

  try {
    const image = sharp(buffer, { limitInputPixels: 25_000_000, failOn: 'error' });
    const metadata = await image.metadata();
    const expectedFormat = ['.jpg', '.jpeg'].includes(extension.toLowerCase()) ? 'jpeg' : extension.toLowerCase().slice(1);
    if (metadata.format !== expectedFormat || !metadata.width || !metadata.height) {
      throw new AppError({ code: ErrorCodes.VALIDATION_ERROR, message: 'Nội dung ảnh không phù hợp với định dạng file đã chọn.', statusCode: 400, details: { field: 'file' } });
    }

    // Chỉ resize nếu ảnh lớn hơn MAX_IMAGE_DIMENSION
    const needsResize =
      (metadata.width && metadata.width > MAX_IMAGE_DIMENSION) ||
      (metadata.height && metadata.height > MAX_IMAGE_DIMENSION);

    if (needsResize) {
      image.resize({
        width: MAX_IMAGE_DIMENSION,
        height: MAX_IMAGE_DIMENSION,
        fit: 'inside',
        withoutEnlargement: true
      });
    }

    // Convert sang WebP (sharp mặc định strip EXIF)
    const processedBuffer = await image
      .webp({ quality: WEBP_QUALITY })
      .toBuffer();

    return {
      buffer: processedBuffer,
      extension: '.webp',
      mimeType: 'image/webp'
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError({ code: ErrorCodes.VALIDATION_ERROR, message: 'Không đọc được ảnh hoặc ảnh vượt giới hạn 25 triệu điểm ảnh. Hãy chọn ảnh JPG, PNG hoặc WebP hợp lệ.', statusCode: 400, details: { field: 'file' } });
  }
}
