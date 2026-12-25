import Busboy from 'busboy';
import express, { type NextFunction, type RequestHandler, type Response } from 'express';
import { Timestamp } from 'firebase-admin/firestore';
import { z } from 'zod';
import {
  MAX_ID_LENGTH,
  MEDIA_MAX_BYTES,
  MEDIA_PER_DAY,
  MEDIA_SIGNED_URL_SECONDS,
  SAFE_ID_PATTERN,
} from '../../src/config';
import type {
  ChatDoc,
  FirestoreTimestamp,
  MediaDoc,
  ProfileDoc,
  SetProfileAvatarResponse,
  SignedMediaUrlResponse,
  UploadMediaResponse,
  UserDoc,
} from '../../src/types';
import { requireAuth, type AuthenticatedRequest } from '../lib/auth';
import { isValidEntityId } from '../lib/chatValidation';
import { AppError } from '../lib/errors';
import { db } from '../lib/firebaseAdmin';
import {
  buildMediaQuotaDocId,
  canAccessMediaRecord,
  generateRandomMediaId,
  generateRandomObjectKey,
  sanitizeAndReencodeImage,
} from '../lib/mediaProcessing';
import {
  getEnvStorageClient,
  type ObjectStorageClient,
} from '../lib/s3Storage';
import { nextMidnightInTzMs, normalizeTimeZone } from '../lib/usageLimits';

const safeIdRegex = new RegExp(SAFE_ID_PATTERN);
const setAvatarBodySchema = z
  .object({
    mediaId: z
      .string()
      .trim()
      .min(1, 'mediaId is required.')
      .max(MAX_ID_LENGTH, 'mediaId is too long.')
      .regex(safeIdRegex, 'Invalid mediaId.'),
  })
  .strict();

export interface MediaStore {
  getUserTz(uid: string): Promise<string>;
  consumeDailyMediaQuota(params: { uid: string; nowMs: number; tz: string }): Promise<number>;
  createMediaRecord(mediaId: string, doc: MediaDoc): Promise<void>;
  getMediaRecord(mediaId: string): Promise<MediaDoc | null>;
  getChatMembers(chatId: string): Promise<string[] | null>;
  setProfileAvatar(params: {
    uid: string;
    mediaId: string;
    nowMs: number;
  }): Promise<{ profile: ProfileDoc; oldObjectKey: string | null }>;
}

export const firestoreMediaStore: MediaStore = {
  async getUserTz(uid) {
    const snap = await db.collection('users').doc(uid).get();
    if (!snap.exists) return 'UTC';
    const data = snap.data() as Partial<UserDoc>;
    return normalizeTimeZone(data.tz);
  },

  async consumeDailyMediaQuota({ uid, nowMs, tz }) {
    const quotaDocId = buildMediaQuotaDocId(uid, nowMs, tz);
    const quotaRef = db.collection('rate_limits').doc(quotaDocId);
    const resetMs = nextMidnightInTzMs(nowMs, tz);
    const expiresAt = Timestamp.fromMillis(resetMs + 60 * 60 * 1000);

    return db.runTransaction(async (tx) => {
      const snap = await tx.get(quotaRef);
      const currentCount = snap.exists
        ? Number((snap.data() as { count?: unknown }).count ?? 0)
        : 0;

      if (currentCount >= MEDIA_PER_DAY) {
        throw new AppError(
          'rate_limited',
          `You can upload up to ${MEDIA_PER_DAY} images per day. Try again tomorrow.`,
          429
        );
      }

      const nextCount = currentCount + 1;
      tx.set(
        quotaRef,
        {
          uid,
          kind: 'media',
          count: nextCount,
          updatedAt: Timestamp.fromMillis(nowMs),
          expiresAt,
        },
        { merge: true }
      );
      return nextCount;
    });
  },

  async createMediaRecord(mediaId, doc) {
    await db.collection('media').doc(mediaId).set(doc);
  },

  async getMediaRecord(mediaId) {
    const snap = await db.collection('media').doc(mediaId).get();
    if (!snap.exists) return null;
    return snap.data() as MediaDoc;
  },

  async getChatMembers(chatId) {
    const snap = await db.collection('chats').doc(chatId).get();
    if (!snap.exists) return null;
    const chat = snap.data() as ChatDoc;
    return Array.isArray(chat.memberUids) ? chat.memberUids : [];
  },

  async setProfileAvatar({ uid, mediaId, nowMs }) {
    const mediaRef = db.collection('media').doc(mediaId);
    const profileRef = db.collection('profiles').doc(uid);
    const userRef = db.collection('users').doc(uid);
    const nowIso = new Date(nowMs).toISOString();

    return db.runTransaction(async (tx) => {
      const [mediaSnap, profileSnap, userSnap] = await Promise.all([
        tx.get(mediaRef),
        tx.get(profileRef),
        tx.get(userRef),
      ]);

      if (!profileSnap.exists || !userSnap.exists) {
        throw new AppError('not_found', 'Profile not found. Complete setup first.', 404);
      }
      if (!mediaSnap.exists) {
        throw new AppError('not_found', 'Uploaded image not found.', 404);
      }

      const media = mediaSnap.data() as MediaDoc;
      if (media.ownerId !== uid) {
        throw new AppError('forbidden', 'You can only use your own uploaded image as an avatar.', 403);
      }
      if (media.kind === 'chat') {
        throw new AppError(
          'validation_error',
          'Chat images cannot be reused as a profile avatar. Upload a new image.',
          400
        );
      }

      const currentProfile = profileSnap.data() as ProfileDoc;
      const previousAvatarMediaId =
        currentProfile.avatarMediaId && currentProfile.avatarMediaId !== mediaId
          ? currentProfile.avatarMediaId
          : null;

      let oldObjectKey: string | null = null;
      if (previousAvatarMediaId) {
        const oldMediaRef = db.collection('media').doc(previousAvatarMediaId);
        const oldMediaSnap = await tx.get(oldMediaRef);
        if (oldMediaSnap.exists) {
          const oldMedia = oldMediaSnap.data() as MediaDoc;
          if (oldMedia.ownerId === uid) {
            oldObjectKey = oldMedia.objectKey;
            tx.delete(oldMediaRef);
          }
        }
      }

      tx.update(mediaRef, {
        kind: 'avatar',
        chatId: null,
        messageId: null,
      });

      const updatedProfile: ProfileDoc = {
        ...currentProfile,
        photoUrl: null,
        avatarMediaId: mediaId,
      };
      tx.update(profileRef, {
        photoUrl: null,
        avatarMediaId: mediaId,
      });
      tx.update(userRef, {
        lastActiveAt: nowIso,
      });

      return { profile: updatedProfile, oldObjectKey };
    });
  },
};

/**
 * Streams a multipart/form-data request, accepting ONLY field 'file' and reading at most
 * MEDIA_MAX_BYTES bytes. Rejects oversized bodies, missing file parts, or multiple files.
 */
function readSingleMultipartFile(
  req: express.Request,
  maxBytes: number
): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const contentType = String(req.headers['content-type'] || '');
    if (!contentType.toLowerCase().startsWith('multipart/form-data')) {
      reject(
        new AppError(
          'validation_error',
          'Upload must use multipart/form-data with field "file".',
          400
        )
      );
      return;
    }

    let settled = false;
    const fail = (err: AppError) => {
      if (settled) return;
      settled = true;
      req.unpipe(bb);
      req.resume();
      reject(err);
    };
    const succeed = (buf: Buffer) => {
      if (settled) return;
      settled = true;
      resolve(buf);
    };

    let bb: Busboy.Busboy;
    try {
      bb = Busboy({
        headers: req.headers,
        limits: {
          fileSize: maxBytes,
          files: 1,
          fields: 5,
          parts: 6,
        },
      });
    } catch {
      fail(new AppError('validation_error', 'Invalid multipart upload header.', 400));
      return;
    }

    let foundFile = false;
    let totalBytes = 0;
    const chunks: Buffer[] = [];

    bb.on('file', (fieldName, stream) => {
      if (fieldName !== 'file') {
        stream.resume();
        fail(new AppError('validation_error', 'File must be uploaded in field "file".', 400));
        return;
      }
      if (foundFile) {
        stream.resume();
        fail(new AppError('validation_error', 'Only one image can be uploaded per request.', 400));
        return;
      }
      foundFile = true;

      stream.on('data', (chunk: Buffer) => {
        if (settled) return;
        totalBytes += chunk.length;
        if (totalBytes > maxBytes) {
          stream.resume();
          fail(
            new AppError(
              'media_too_large',
              `Image exceeds the ${Math.floor(maxBytes / 1_000_000)} MB upload limit.`,
              413
            )
          );
          return;
        }
        chunks.push(chunk);
      });

      stream.on('limit', () => {
        stream.resume();
        fail(
          new AppError(
            'media_too_large',
            `Image exceeds the ${Math.floor(maxBytes / 1_000_000)} MB upload limit.`,
            413
          )
        );
      });

      stream.on('error', () => {
        fail(new AppError('validation_error', 'Failed reading uploaded image stream.', 400));
      });
    });

    bb.on('filesLimit', () => {
      fail(new AppError('validation_error', 'Only one image can be uploaded per request.', 400));
    });

    bb.on('error', () => {
      fail(new AppError('validation_error', 'Malformed multipart upload body.', 400));
    });

    bb.on('finish', () => {
      if (settled) return;
      if (!foundFile || totalBytes === 0) {
        fail(new AppError('validation_error', 'Attach an image in field "file".', 400));
        return;
      }
      succeed(Buffer.concat(chunks, totalBytes));
    });

    req.on('error', () => {
      fail(new AppError('validation_error', 'Upload connection interrupted.', 400));
    });

    req.pipe(bb);
  });
}

export interface MediaRouterDeps {
  store?: MediaStore;
  getStorage?: () => ObjectStorageClient | null;
  authMiddleware?: RequestHandler;
  nowFn?: () => number;
}

export function createMediaRouter(deps: MediaRouterDeps = {}): express.Router {
  const store = deps.store ?? firestoreMediaStore;
  const getStorage = deps.getStorage ?? (() => getEnvStorageClient());
  const authMiddleware = deps.authMiddleware ?? requireAuth;
  const nowFn = deps.nowFn ?? (() => Date.now());

  const router = express.Router();

  // POST /api/media (multipart/form-data, field 'file')
  router.post(
    '/media',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.uid!;
        const storage = getStorage();
        if (!storage) {
          throw new AppError(
            'media_not_configured',
            'Image storage is not configured on this server.',
            503
          );
        }

        const rawBuffer = await readSingleMultipartFile(req, MEDIA_MAX_BYTES);
        const sanitized = await sanitizeAndReencodeImage(rawBuffer);

        const nowMs = nowFn();
        const tz = await store.getUserTz(uid);
        await store.consumeDailyMediaQuota({ uid, nowMs, tz });

        const mediaId = generateRandomMediaId();
        const objectKey = generateRandomObjectKey(sanitized.extension);

        await storage.putObject({
          key: objectKey,
          body: sanitized.buffer,
          contentType: sanitized.mimeType,
        });

        const mediaDoc: MediaDoc = {
          ownerId: uid,
          objectKey,
          mimeType: sanitized.mimeType,
          bytes: sanitized.bytes,
          width: sanitized.width,
          height: sanitized.height,
          kind: 'unassigned',
          chatId: null,
          messageId: null,
          createdAt: Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp,
        };

        try {
          await store.createMediaRecord(mediaId, mediaDoc);
        } catch (dbErr) {
          // Avoid orphaned object in bucket if metadata write fails
          await storage.deleteObject({ key: objectKey }).catch(() => {});
          throw dbErr;
        }

        const data: UploadMediaResponse = {
          mediaId,
          w: sanitized.width,
          h: sanitized.height,
          mimeType: sanitized.mimeType,
          bytes: sanitized.bytes,
        };
        res.status(201).json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // GET /api/media/:id/url?chatId=
  router.get(
    '/media/:id/url',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.uid!;
        const storage = getStorage();
        if (!storage) {
          throw new AppError(
            'media_not_configured',
            'Image storage is not configured on this server.',
            503
          );
        }

        const mediaId = String(req.params.id || '').trim();
        if (!isValidEntityId(mediaId)) {
          throw new AppError('validation_error', 'Invalid media ID.', 400);
        }

        const rawChatId = typeof req.query.chatId === 'string' ? req.query.chatId.trim() : '';
        if (rawChatId && !isValidEntityId(rawChatId)) {
          throw new AppError('validation_error', 'Invalid chat ID.', 400);
        }
        const chatId = rawChatId || null;

        const media = await store.getMediaRecord(mediaId);
        if (!media) {
          throw new AppError('not_found', 'Image not found.', 404);
        }

        let isCallerChatMember = false;
        let isOwnerChatMember = false;
        if (chatId) {
          const members = await store.getChatMembers(chatId);
          if (members) {
            isCallerChatMember = members.includes(uid);
            isOwnerChatMember = members.includes(media.ownerId);
          }
        }

        const allowed = canAccessMediaRecord({
          media,
          uid,
          chatId,
          isCallerChatMember,
          isOwnerChatMember,
        });
        if (!allowed) {
          throw new AppError('forbidden', 'You do not have access to this image.', 403);
        }

        const signed = storage.getSignedReadUrl({
          key: media.objectKey,
          expiresSeconds: MEDIA_SIGNED_URL_SECONDS,
          nowDate: new Date(nowFn()),
        });

        const data: SignedMediaUrlResponse = {
          mediaId,
          url: signed.url,
          expiresAt: signed.expiresAt,
          expiresInSeconds: signed.expiresInSeconds,
          w: media.width,
          h: media.height,
        };
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/profile/avatar { mediaId }
  router.post(
    '/profile/avatar',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.uid!;
        const storage = getStorage();
        if (!storage) {
          throw new AppError(
            'media_not_configured',
            'Image storage is not configured on this server.',
            503
          );
        }

        const parsed = setAvatarBodySchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(
            'validation_error',
            parsed.error.issues[0]?.message || 'Valid mediaId is required.',
            400
          );
        }

        const { profile, oldObjectKey } = await store.setProfileAvatar({
          uid,
          mediaId: parsed.data.mediaId,
          nowMs: nowFn(),
        });

        // Delete the previous avatar object from the private bucket when replaced
        if (oldObjectKey) {
          await storage.deleteObject({ key: oldObjectKey }).catch((delErr) => {
            console.warn(
              JSON.stringify({
                event: 'avatar_old_object_delete_failed',
                uid,
                message: delErr instanceof Error ? delErr.message : 'unknown',
              })
            );
          });
        }

        const data: SetProfileAvatarResponse = {
          profile,
          avatarMediaId: parsed.data.mediaId,
        };
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
