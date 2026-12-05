import sharp from "sharp";

const MAX_SIDE = 1600;

/**
 * Decodes an uploaded picture and re-encodes it as JPEG.
 * - Proves the bytes really are an image (anything else throws).
 * - Applies the EXIF rotation, then drops all metadata, including the GPS position of the phone.
 * - Caps the size.
 */
export async function sanitizePhoto(input: Buffer): Promise<Buffer> {
  return sharp(input, { failOn: "error", limitInputPixels: 50_000_000 })
    .rotate()
    .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 84 })
    .toBuffer();
}
