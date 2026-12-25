import crypto from 'node:crypto';
import sharp from 'sharp';
import {
  MEDIA_MAX_BYTES,
  MEDIA_MAX_DIMENSION,
  MEDIA_TYPES,
  type AllowedMediaMimeType,
} from '../../src/config';
import type { MediaDoc } from '../../src/types';
import { AppError } from './errors';
import { formatDateKeyInTz } from './usageLimits';

export interface SanitizedImageResult {
  buffer: Buffer;
  mimeType: AllowedMediaMimeType;
  extension: 'jpg' | 'png' | 'webp';
  width: number;
  height: number;
  bytes: number;
}

const MAX_INPUT_PIXELS = 40_000_000;

/**
 * Inspects ONLY the leading magic bytes of a file buffer to determine whether it is
 * a genuine JPEG, PNG, or WebP image. Ignores filenames and client Content-Type headers.
 * Rejects SVG, scripts, HTML, GIF, PDF, executables, and all other file types.
 */
export function detectImageMimeFromMagicBytes(buf: Uint8Array): AllowedMediaMimeType | null {
  if (!buf || buf.length < 12) {
    return null;
  }

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return MEDIA_TYPES.includes('image/jpeg') ? 'image/jpeg' : null;
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return MEDIA_TYPES.includes('image/png') ? 'image/png' : null;
  }

  // WebP: "RIFF" (52 49 46 46) at 0..3 and "WEBP" (57 45 42 50) at 8..11
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return MEDIA_TYPES.includes('image/webp') ? 'image/webp' : null;
  }

  return null;
}

function mimeToSharpFormat(mimeType: AllowedMediaMimeType): 'jpeg' | 'png' | 'webp' {
  switch (mimeType) {
    case 'image/jpeg':
      return 'jpeg';
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
  }
}

function mimeToExtension(mimeType: AllowedMediaMimeType): 'jpg' | 'png' | 'webp' {
  switch (mimeType) {
    case 'image/jpeg':
      return 'jpg';
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
  }
}

/**
 * Validates raw upload bytes by magic header, decodes with sharp, applies EXIF orientation,
 * resizes to at most MEDIA_MAX_DIMENSION (1600px) on the longest side without upscaling,
 * strips all EXIF/XMP/IPTC/ICC metadata, and re-encodes in the detected format.
 */
export async function sanitizeAndReencodeImage(
  inputBuffer: Buffer
): Promise<SanitizedImageResult> {
  if (!Buffer.isBuffer(inputBuffer) || inputBuffer.length === 0) {
    throw new AppError('validation_error', 'Image file is empty.', 400);
  }
  if (inputBuffer.length > MEDIA_MAX_BYTES) {
    throw new AppError(
      'media_too_large',
      `Image exceeds the ${Math.floor(MEDIA_MAX_BYTES / 1_000_000)} MB upload limit.`,
      413
    );
  }

  const detectedMime = detectImageMimeFromMagicBytes(inputBuffer);
  if (!detectedMime) {
    throw new AppError(
      'invalid_media_type',
      'Only JPEG, PNG, and WebP images are supported.',
      400
    );
  }

  const expectedFormat = mimeToSharpFormat(detectedMime);

  try {
    const probe = sharp(inputBuffer, {
      limitInputPixels: MAX_INPUT_PIXELS,
      failOn: 'error',
    });
    const meta = await probe.metadata();
    if (!meta.format || meta.format !== expectedFormat || !meta.width || !meta.height) {
      throw new AppError(
        'invalid_media_type',
        'Image file could not be verified as a valid JPEG, PNG, or WebP.',
        400
      );
    }

    // Re-encode pipeline: auto-rotate from EXIF orientation, cap at 1600px, and strip ALL metadata
    // (sharp strips EXIF/XMP/IPTC/ICC metadata whenever .withMetadata()/.keepMetadata() is omitted).
    let pipeline = sharp(inputBuffer, {
      limitInputPixels: MAX_INPUT_PIXELS,
      failOn: 'error',
    })
      .rotate()
      .resize({
        width: MEDIA_MAX_DIMENSION,
        height: MEDIA_MAX_DIMENSION,
        fit: 'inside',
        withoutEnlargement: true,
      });

    if (detectedMime === 'image/jpeg') {
      pipeline = pipeline.jpeg({ quality: 84, mozjpeg: true });
    } else if (detectedMime === 'image/png') {
      pipeline = pipeline.png({ compressionLevel: 8 });
    } else {
      pipeline = pipeline.webp({ quality: 84 });
    }

    const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });

    if (!data || data.length === 0 || info.width < 1 || info.height < 1) {
      throw new AppError('invalid_media_type', 'Failed to re-encode image.', 400);
    }
    if (info.width > MEDIA_MAX_DIMENSION || info.height > MEDIA_MAX_DIMENSION) {
      throw new AppError('invalid_media_type', 'Image dimensions exceed maximum allowed.', 400);
    }
    if (data.length > MEDIA_MAX_BYTES) {
      throw new AppError(
        'media_too_large',
        `Processed image exceeds the ${Math.floor(MEDIA_MAX_BYTES / 1_000_000)} MB limit.`,
        413
      );
    }

    return {
      buffer: data,
      mimeType: detectedMime,
      extension: mimeToExtension(detectedMime),
      width: info.width,
      height: info.height,
      bytes: data.length,
    };
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(
      'invalid_media_type',
      'Image file is corrupted or unsupported. Upload a valid JPEG, PNG, or WebP image.',
      400
    );
  }
}

export function generateRandomMediaId(): string {
  return `med_${crypto.randomBytes(12).toString('hex')}`;
}

export function generateRandomObjectKey(extension: 'jpg' | 'png' | 'webp'): string {
  return `media/${crypto.randomBytes(24).toString('hex')}.${extension}`;
}

export function buildMediaQuotaDocId(uid: string, nowMs: number, tz: string): string {
  const dayKey = formatDateKeyInTz(nowMs, tz);
  return `media_daily_${uid}_${dayKey}`;
}

/**
 * Authorization check for GET /api/media/:id/url?chatId=
 * - Chat image: requires matching chatId AND caller must be a member of that chat.
 * - Avatar image: allowed for the owner of that avatar, OR a fellow member of chatId.
 * - Unassigned (newly uploaded, not yet attached): allowed ONLY for the uploader.
 */
export function canAccessMediaRecord(params: {
  media: Pick<MediaDoc, 'ownerId' | 'kind' | 'chatId'>;
  uid: string;
  chatId: string | null;
  isCallerChatMember: boolean;
  isOwnerChatMember: boolean;
}): boolean {
  const { media, uid, chatId, isCallerChatMember, isOwnerChatMember } = params;

  if (media.kind === 'avatar') {
    if (media.ownerId === uid) return true;
    return Boolean(chatId) && isCallerChatMember && isOwnerChatMember;
  }

  if (media.kind === 'chat') {
    return Boolean(chatId) && media.chatId === chatId && isCallerChatMember;
  }

  if (media.kind === 'unassigned') {
    return media.ownerId === uid;
  }

  return false;
}
