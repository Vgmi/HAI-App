import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { MEDIA_MAX_BYTES, MEDIA_MAX_DIMENSION } from '../../src/config';
import {
  canAccessMediaRecord,
  detectImageMimeFromMagicBytes,
  generateRandomObjectKey,
  sanitizeAndReencodeImage,
} from './mediaProcessing';

test('detectImageMimeFromMagicBytes detects JPEG, PNG, and WebP strictly by first bytes', async () => {
  const jpeg = await sharp({
    create: { width: 16, height: 16, channels: 3, background: { r: 200, g: 100, b: 50 } },
  })
    .jpeg()
    .toBuffer();

  const png = await sharp({
    create: { width: 16, height: 16, channels: 4, background: { r: 50, g: 120, b: 200, alpha: 1 } },
  })
    .png()
    .toBuffer();

  const webp = await sharp({
    create: { width: 16, height: 16, channels: 3, background: { r: 20, g: 200, b: 90 } },
  })
    .webp()
    .toBuffer();

  assert.equal(detectImageMimeFromMagicBytes(jpeg), 'image/jpeg');
  assert.equal(detectImageMimeFromMagicBytes(png), 'image/png');
  assert.equal(detectImageMimeFromMagicBytes(webp), 'image/webp');

  // Reject SVG, HTML, scripts, GIF, PDF, and empty/short buffers
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  const html = Buffer.from('<!doctype html><html><body>hi</body></html>');
  const gif = Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;');
  const pdf = Buffer.from('%PDF-1.7\n1 0 obj\nendobj');

  assert.equal(detectImageMimeFromMagicBytes(svg), null);
  assert.equal(detectImageMimeFromMagicBytes(html), null);
  assert.equal(detectImageMimeFromMagicBytes(gif), null);
  assert.equal(detectImageMimeFromMagicBytes(pdf), null);
  assert.equal(detectImageMimeFromMagicBytes(Buffer.from('short')), null);
});

test('sanitizeAndReencodeImage resizes images over 1600px and strips all EXIF metadata', async () => {
  // Build a 2400x1200 JPEG with embedded EXIF metadata
  const hugeJpegWithExif = await sharp({
    create: { width: 2400, height: 1200, channels: 3, background: { r: 80, g: 140, b: 220 } },
  })
    .withMetadata({
      exif: {
        IFD0: {
          Copyright: 'Secret GPS Location Photographer',
          Software: 'LeakyCamera 1.0',
        },
      },
    })
    .jpeg({ quality: 90 })
    .toBuffer();

  const beforeMeta = await sharp(hugeJpegWithExif).metadata();
  assert.ok(beforeMeta.exif && beforeMeta.exif.length > 0, 'Test fixture should contain EXIF');

  const sanitized = await sanitizeAndReencodeImage(hugeJpegWithExif);
  assert.equal(sanitized.mimeType, 'image/jpeg');
  assert.equal(sanitized.extension, 'jpg');
  assert.equal(sanitized.width, MEDIA_MAX_DIMENSION);
  assert.equal(sanitized.height, 800);
  assert.ok(sanitized.bytes > 0 && sanitized.bytes <= MEDIA_MAX_BYTES);

  const afterMeta = await sharp(sanitized.buffer).metadata();
  assert.equal(afterMeta.exif, undefined, 'EXIF metadata must be stripped');
  assert.equal(afterMeta.xmp, undefined, 'XMP metadata must be stripped');
  assert.equal(afterMeta.iptc, undefined, 'IPTC metadata must be stripped');
});

test('sanitizeAndReencodeImage rejects SVG disguised as image, corrupted bytes, and oversized payloads', async () => {
  const svgBuf = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>');
  await assert.rejects(() => sanitizeAndReencodeImage(svgBuf), /Only JPEG, PNG, and WebP/);

  // Fake JPEG header followed by script garbage
  const fakeJpeg = Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
    Buffer.from('<script>alert(1)</script>not-a-real-jpeg'),
  ]);
  await assert.rejects(() => sanitizeAndReencodeImage(fakeJpeg), /corrupted|unsupported|verified/i);

  // Oversized buffer > MEDIA_MAX_BYTES
  const oversized = Buffer.alloc(MEDIA_MAX_BYTES + 1, 0xff);
  await assert.rejects(() => sanitizeAndReencodeImage(oversized), /upload limit/);
});

test('generateRandomObjectKey creates unguessable keys with safe extensions', () => {
  const k1 = generateRandomObjectKey('webp');
  const k2 = generateRandomObjectKey('webp');
  assert.notEqual(k1, k2);
  assert.match(k1, /^media\/[a-f0-9]{48}\.webp$/);
});

test('canAccessMediaRecord enforces chat membership for chat images and owner-or-shared-chat for avatars', () => {
  const chatMedia = { ownerId: 'u_alice', kind: 'chat' as const, chatId: 'chat_1' };
  assert.equal(
    canAccessMediaRecord({
      media: chatMedia,
      uid: 'u_bob',
      chatId: 'chat_1',
      isCallerChatMember: true,
      isOwnerChatMember: true,
    }),
    true
  );
  assert.equal(
    canAccessMediaRecord({
      media: chatMedia,
      uid: 'u_eve',
      chatId: 'chat_1',
      isCallerChatMember: false,
      isOwnerChatMember: true,
    }),
    false
  );
  assert.equal(
    canAccessMediaRecord({
      media: chatMedia,
      uid: 'u_bob',
      chatId: 'chat_other',
      isCallerChatMember: true,
      isOwnerChatMember: true,
    }),
    false
  );

  const avatarMedia = { ownerId: 'u_alice', kind: 'avatar' as const, chatId: null };
  // Owner can always access own avatar without chatId
  assert.equal(
    canAccessMediaRecord({
      media: avatarMedia,
      uid: 'u_alice',
      chatId: null,
      isCallerChatMember: false,
      isOwnerChatMember: false,
    }),
    true
  );
  // Stranger without shared chat cannot access avatar
  assert.equal(
    canAccessMediaRecord({
      media: avatarMedia,
      uid: 'u_eve',
      chatId: null,
      isCallerChatMember: false,
      isOwnerChatMember: false,
    }),
    false
  );
  // Fellow member of a shared chat can view avatar
  assert.equal(
    canAccessMediaRecord({
      media: avatarMedia,
      uid: 'u_bob',
      chatId: 'chat_1',
      isCallerChatMember: true,
      isOwnerChatMember: true,
    }),
    true
  );
});
