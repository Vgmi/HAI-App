import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import sharp from 'sharp';
import { MEDIA_MAX_BYTES, MEDIA_PER_DAY } from '../src/config';
import type { ChatDoc, MediaDoc, ProfileDoc, StoredMessageWithId } from '../src/types';
import type { AuthenticatedRequest } from './lib/auth';
import { summarizeMessageBlocksForContext } from './lib/context';
import { AppError, errorHandler } from './lib/errors';
import type { ObjectStorageClient } from './lib/s3Storage';
import { createMediaRouter, type MediaStore } from './routes/mediaRoutes';
import { createMessageRouter, type MessageStore } from './routes/messageRoutes';

function buildMultipartBody(params: {
  boundary: string;
  fieldName: string;
  filename: string;
  contentType: string;
  data: Buffer;
}): Buffer {
  const { boundary, fieldName, filename, contentType, data } = params;
  const head = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="${fieldName}"; filename="${filename}"\r\n` +
      `Content-Type: ${contentType}\r\n\r\n`,
    'utf8'
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
  return Buffer.concat([head, data, tail]);
}

function createTestHarness(options?: { storageConfigured?: boolean }) {
  const mediaMap = new Map<string, MediaDoc>();
  const bucketObjects = new Map<string, { body: Buffer; contentType: string }>();
  const deletedKeys: string[] = [];
  const dailyCounts = new Map<string, number>();
  const chats = new Map<string, ChatDoc>([
    [
      'chat_1',
      {
        kind: 'group',
        title: 'Design Team',
        createdBy: 'u_alice',
        createdAt: new Date().toISOString(),
        lastMessageAt: new Date().toISOString(),
        lastPreview: { text: '', fromName: '', ai: false },
        memberUids: ['u_alice', 'u_bob'],
        memberCount: 2,
        aiId: null,
        rules: {
          aiMentionOnly: true,
          quietHours: { on: false, start: '23:00', end: '08:00' },
          allowFights: true,
          onlyAdminsAddAIs: false,
          aiPerHour: 10,
          instructions: '',
        },
        summaries: { on: false, time: '20:00', writerAiId: null, includeVotes: false },
      },
    ],
  ]);
  const profiles = new Map<string, ProfileDoc>([
    ['u_alice', { displayName: 'Alice', username: 'alice', photoUrl: null, avatarMediaId: null, deleted: false }],
    ['u_bob', { displayName: 'Bob', username: 'bob', photoUrl: null, avatarMediaId: null, deleted: false }],
    ['u_eve', { displayName: 'Eve', username: 'eve', photoUrl: null, avatarMediaId: null, deleted: false }],
  ]);
  const messages: StoredMessageWithId[] = [];

  const storage: ObjectStorageClient = {
    async putObject({ key, body, contentType }) {
      bucketObjects.set(key, { body: Buffer.from(body), contentType });
    },
    async deleteObject({ key }) {
      deletedKeys.push(key);
      bucketObjects.delete(key);
    },
    getSignedReadUrl({ key, expiresSeconds = 300, nowDate = new Date() }) {
      return {
        url: `https://private-bucket.r2.cloudflarestorage.com/hai/${key}?X-Amz-Expires=${expiresSeconds}&X-Amz-Signature=deadbeef`,
        expiresAt: new Date(nowDate.getTime() + expiresSeconds * 1000).toISOString(),
        expiresInSeconds: expiresSeconds,
      };
    },
  };

  const mediaStore: MediaStore = {
    async getUserTz() {
      return 'UTC';
    },
    async consumeDailyMediaQuota({ uid }) {
      const next = (dailyCounts.get(uid) ?? 0) + 1;
      if (next > MEDIA_PER_DAY) {
        throw new AppError('rate_limited', 'Daily image upload limit reached.', 429);
      }
      dailyCounts.set(uid, next);
      return next;
    },
    async createMediaRecord(mediaId, doc) {
      mediaMap.set(mediaId, doc);
    },
    async getMediaRecord(mediaId) {
      return mediaMap.get(mediaId) ?? null;
    },
    async getChatMembers(chatId) {
      return chats.get(chatId)?.memberUids ?? null;
    },
    async setProfileAvatar({ uid, mediaId }) {
      const media = mediaMap.get(mediaId);
      const profile = profiles.get(uid);
      if (!profile) throw new AppError('not_found', 'Profile not found.', 404);
      if (!media) throw new AppError('not_found', 'Media not found.', 404);
      if (media.ownerId !== uid) throw new AppError('forbidden', 'Not your media.', 403);
      if (media.kind === 'chat') throw new AppError('validation_error', 'Chat media cannot be avatar.', 400);

      let oldObjectKey: string | null = null;
      if (profile.avatarMediaId && profile.avatarMediaId !== mediaId) {
        const old = mediaMap.get(profile.avatarMediaId);
        if (old && old.ownerId === uid) {
          oldObjectKey = old.objectKey;
          mediaMap.delete(profile.avatarMediaId);
        }
      }

      media.kind = 'avatar';
      const updated: ProfileDoc = { ...profile, photoUrl: null, avatarMediaId: mediaId };
      profiles.set(uid, updated);
      return { profile: updated, oldObjectKey };
    },
  };

  const messageStore: MessageStore = {
    async getChat(chatId) {
      return chats.get(chatId) ?? null;
    },
    async getMember() {
      return {
        role: 'member',
        joinedAt: new Date().toISOString(),
        clearedAt: null,
        lastReadAt: null,
        muted: false,
        pinned: false,
        favourite: false,
        archived: false,
      };
    },
    async isBanned() {
      return false;
    },
    async hasBlockBetween() {
      return false;
    },
    async getProfile(uid) {
      return profiles.get(uid) ?? null;
    },
    async findMessageByClientId() {
      return null;
    },
    async getMessage() {
      return null;
    },
    async getChatAis() {
      return [];
    },
    async getMedia(mediaId) {
      return mediaMap.get(mediaId) ?? null;
    },
    async consumeRateLimits() {
      return { ok: true };
    },
    async writeMessageAndUpdateChatBatch({
      chatId,
      senderId,
      clientId,
      blocks,
      attachedMediaIds,
      replyTo,
      ask,
      mentions,
    }) {
      const msg: StoredMessageWithId = {
        id: `msg_${messages.length + 1}`,
        senderId,
        aiId: null,
        kind: 'msg',
        blocks,
        replyTo,
        clientId,
        createdAt: new Date().toISOString(),
        editedAt: null,
        deletedAt: null,
        aiHandled: false,
        mentions,
        ask,
      };
      messages.push(msg);
      for (const mid of attachedMediaIds ?? []) {
        const m = mediaMap.get(mid);
        if (m) {
          m.kind = 'chat';
          m.chatId = chatId;
          m.messageId = msg.id;
        }
      }
      return msg;
    },
    async editMessage() {
      throw new Error('unused');
    },
    async deleteMessageForEveryone() {
      throw new Error('unused');
    },
  };

  const storageEnabled = options?.storageConfigured ?? true;
  const fakeAuth: express.RequestHandler = (req, _res, next) => {
    const uid = String(req.headers['x-test-uid'] || '').trim();
    if (!uid) {
      next(new AppError('unauthenticated', 'Missing auth', 401));
      return;
    }
    (req as AuthenticatedRequest).uid = uid;
    next();
  };

  const app = express();
  app.use('/api', express.json({ limit: '100kb' }));
  app.use(
    '/api',
    createMediaRouter({
      store: mediaStore,
      getStorage: () => (storageEnabled ? storage : null),
      authMiddleware: fakeAuth,
    })
  );
  app.use(
    '/api',
    createMessageRouter({
      store: messageStore,
      authMiddleware: fakeAuth,
      afterSendHook: async () => {},
      mediaEnabledFn: () => storageEnabled,
    })
  );
  app.use(errorHandler);

  return { app, mediaMap, bucketObjects, deletedKeys, profiles, messages };
}

async function startServer(app: express.Express): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test('Task 24 end-to-end: upload image, post image block, fetch 5-min signed URL, replace avatar, and enforce security', async () => {
  const h = createTestHarness({ storageConfigured: true });
  const srv = await startServer(h.app);

  try {
    // 1. Create a real 2000x1000 PNG with metadata
    const pngBuf = await sharp({
      create: { width: 2000, height: 1000, channels: 4, background: { r: 20, g: 130, b: 220, alpha: 1 } },
    })
      .png()
      .toBuffer();

    const boundary = '----HaiTestBoundary12345';
    const mpBody = buildMultipartBody({
      boundary,
      fieldName: 'file',
      filename: 'vacation.png',
      contentType: 'application/octet-stream', // intentionally misleading header; server checks first bytes!
      data: pngBuf,
    });

    const uploadRes = await fetch(`${srv.baseUrl}/api/media`, {
      method: 'POST',
      headers: {
        'x-test-uid': 'u_alice',
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      body: new Uint8Array(mpBody),
    });
    assert.equal(uploadRes.status, 201);
    const uploadJson = (await uploadRes.json()) as {
      ok: boolean;
      data: { mediaId: string; w: number; h: number; mimeType: string };
    };
    assert.equal(uploadJson.ok, true);
    assert.equal(uploadJson.data.mimeType, 'image/png');
    assert.equal(uploadJson.data.w, 1600);
    assert.equal(uploadJson.data.h, 800);
    const chatMediaId = uploadJson.data.mediaId;
    assert.ok(h.bucketObjects.size === 1);

    // 2. Reject SVG disguised with image/png filename & header
    const svgBody = buildMultipartBody({
      boundary,
      fieldName: 'file',
      filename: 'evil.png',
      contentType: 'image/png',
      data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
    });
    const svgRes = await fetch(`${srv.baseUrl}/api/media`, {
      method: 'POST',
      headers: {
        'x-test-uid': 'u_alice',
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      body: new Uint8Array(svgBody),
    });
    assert.equal(svgRes.status, 400);
    const svgJson = (await svgRes.json()) as { code: string };
    assert.equal(svgJson.code, 'invalid_media_type');

    // 3. Reject oversized upload (> MEDIA_MAX_BYTES)
    const hugeBody = buildMultipartBody({
      boundary,
      fieldName: 'file',
      filename: 'huge.jpg',
      contentType: 'image/jpeg',
      data: Buffer.alloc(MEDIA_MAX_BYTES + 1024, 0xaa),
    });
    const hugeRes = await fetch(`${srv.baseUrl}/api/media`, {
      method: 'POST',
      headers: {
        'x-test-uid': 'u_alice',
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      body: new Uint8Array(hugeBody),
    });
    assert.equal(hugeRes.status, 413);

    // 4. Bob cannot post Alice's uploaded mediaId
    const hijackRes = await fetch(`${srv.baseUrl}/api/chats/chat_1/messages`, {
      method: 'POST',
      headers: { 'x-test-uid': 'u_bob', 'content-type': 'application/json' },
      body: JSON.stringify({
        clientId: 'cid_hijack',
        blocks: [{ t: 'image', mediaId: chatMediaId, w: 999, h: 999 }],
      }),
    });
    assert.equal(hijackRes.status, 403);

    // 5. Alice posts image block {t:'image', mediaId, w, h}; server stamps authoritative w/h
    const postRes = await fetch(`${srv.baseUrl}/api/chats/chat_1/messages`, {
      method: 'POST',
      headers: { 'x-test-uid': 'u_alice', 'content-type': 'application/json' },
      body: JSON.stringify({
        clientId: 'cid_img_1',
        blocks: [{ t: 'image', mediaId: chatMediaId, w: 100, h: 100 }],
      }),
    });
    assert.equal(postRes.status, 200);
    const postJson = (await postRes.json()) as {
      ok: boolean;
      data: { message: StoredMessageWithId };
    };
    const postedBlock = postJson.data.message.blocks[0];
    assert.equal(postedBlock.type, 'image');
    if (postedBlock.type === 'image') {
      assert.equal(postedBlock.mediaId, chatMediaId);
      assert.equal(postedBlock.w, 1600);
      assert.equal(postedBlock.h, 800);
    }

    // Verify images NEVER enter AI context
    assert.equal(summarizeMessageBlocksForContext(postJson.data.message.blocks), null);

    // 6. Chat member Bob gets 5-minute signed URL; non-member Eve is rejected 403
    const bobUrlRes = await fetch(
      `${srv.baseUrl}/api/media/${chatMediaId}/url?chatId=chat_1`,
      { headers: { 'x-test-uid': 'u_bob' } }
    );
    assert.equal(bobUrlRes.status, 200);
    const bobUrlJson = (await bobUrlRes.json()) as {
      data: { url: string; expiresInSeconds: number };
    };
    assert.equal(bobUrlJson.data.expiresInSeconds, 300);
    assert.match(bobUrlJson.data.url, /X-Amz-Expires=300/);

    const eveUrlRes = await fetch(
      `${srv.baseUrl}/api/media/${chatMediaId}/url?chatId=chat_1`,
      { headers: { 'x-test-uid': 'u_eve' } }
    );
    assert.equal(eveUrlRes.status, 403);

    // 7. Avatar upload & replacement deletes old avatar object from bucket
    const smallJpeg = await sharp({
      create: { width: 200, height: 200, channels: 3, background: { r: 210, g: 90, b: 40 } },
    })
      .jpeg()
      .toBuffer();

    const uploadAvatar = async () => {
      const b = buildMultipartBody({
        boundary,
        fieldName: 'file',
        filename: 'av.jpg',
        contentType: 'image/jpeg',
        data: smallJpeg,
      });
      const r = await fetch(`${srv.baseUrl}/api/media`, {
        method: 'POST',
        headers: {
          'x-test-uid': 'u_alice',
          'content-type': `multipart/form-data; boundary=${boundary}`,
        },
        body: new Uint8Array(b),
      });
      const j = (await r.json()) as { data: { mediaId: string } };
      return j.data.mediaId;
    };

    const av1 = await uploadAvatar();
    const av1Key = h.mediaMap.get(av1)!.objectKey;
    const setAv1 = await fetch(`${srv.baseUrl}/api/profile/avatar`, {
      method: 'POST',
      headers: { 'x-test-uid': 'u_alice', 'content-type': 'application/json' },
      body: JSON.stringify({ mediaId: av1 }),
    });
    assert.equal(setAv1.status, 200);
    assert.equal(h.profiles.get('u_alice')?.avatarMediaId, av1);

    // Owner Alice can read own avatar URL without chatId; stranger Eve cannot
    const ownAvRes = await fetch(`${srv.baseUrl}/api/media/${av1}/url`, {
      headers: { 'x-test-uid': 'u_alice' },
    });
    assert.equal(ownAvRes.status, 200);
    const eveAvRes = await fetch(`${srv.baseUrl}/api/media/${av1}/url`, {
      headers: { 'x-test-uid': 'u_eve' },
    });
    assert.equal(eveAvRes.status, 403);

    // Replace avatar with av2 -> old avatar av1 object is deleted from storage & mediaMap
    const av2 = await uploadAvatar();
    const setAv2 = await fetch(`${srv.baseUrl}/api/profile/avatar`, {
      method: 'POST',
      headers: { 'x-test-uid': 'u_alice', 'content-type': 'application/json' },
      body: JSON.stringify({ mediaId: av2 }),
    });
    assert.equal(setAv2.status, 200);
    assert.equal(h.profiles.get('u_alice')?.avatarMediaId, av2);
    assert.equal(h.mediaMap.has(av1), false);
    assert.ok(h.deletedKeys.includes(av1Key), 'Old avatar object must be deleted on replacement');

    // 8. Daily MEDIA_PER_DAY quota enforcement (Alice already uploaded 3; fill remaining 17, 21st rejected)
    for (let i = 0; i < MEDIA_PER_DAY - 3; i++) {
      const b = buildMultipartBody({
        boundary,
        fieldName: 'file',
        filename: `q${i}.jpg`,
        contentType: 'image/jpeg',
        data: smallJpeg,
      });
      const r = await fetch(`${srv.baseUrl}/api/media`, {
        method: 'POST',
        headers: {
          'x-test-uid': 'u_alice',
          'content-type': `multipart/form-data; boundary=${boundary}`,
        },
        body: new Uint8Array(b),
      });
      assert.equal(r.status, 201);
    }

    const overQuotaBody = buildMultipartBody({
      boundary,
      fieldName: 'file',
      filename: 'over.jpg',
      contentType: 'image/jpeg',
      data: smallJpeg,
    });
    const overQuotaRes = await fetch(`${srv.baseUrl}/api/media`, {
      method: 'POST',
      headers: {
        'x-test-uid': 'u_alice',
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      body: new Uint8Array(overQuotaBody),
    });
    assert.equal(overQuotaRes.status, 429);
  } finally {
    await srv.close();
  }
});

test('Task 24 gracefully returns 503 media_not_configured when S3 secrets are absent', async () => {
  const h = createTestHarness({ storageConfigured: false });
  const srv = await startServer(h.app);

  try {
    const res = await fetch(`${srv.baseUrl}/api/media/med_123/url?chatId=chat_1`, {
      headers: { 'x-test-uid': 'u_alice' },
    });
    assert.equal(res.status, 503);
    const json = (await res.json()) as { code: string };
    assert.equal(json.code, 'media_not_configured');
  } finally {
    await srv.close();
  }
});
