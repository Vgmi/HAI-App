import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type {
  MeResponseData,
  NotificationSettingsPatch,
  PrivacySettingsPatch,
  ProfileDoc,
  UserDoc,
  UserNotificationSettings,
  UserPrivacySettings,
} from '../src/types';
import {
  DEFAULT_APPEARANCE,
  loadAppearanceSettings,
  saveAppearanceSettings,
} from '../src/lib/appearance';
import { allowsByPrivacySetting, isContact, CONTACTS_CHAT_QUERY_LIMIT } from './lib/contacts';
import { AppError, errorHandler } from './lib/errors';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  DEFAULT_PRIVACY_SETTINGS,
  sanitizeGooglePhotoUrl,
  validateNotificationsPatch,
  validatePrivacyPatch,
  validateProfileSetupInput,
  validateProfileUpdateInput,
} from './lib/profileValidation';
import { createProfileRouter, type ProfileStore } from './routes/profileRoutes';
import type { AuthenticatedRequest } from './lib/auth';

function createInMemoryProfileStore(): ProfileStore {
  const users = new Map<string, UserDoc>();
  const profiles = new Map<string, ProfileDoc>();
  const usernames = new Map<string, { uid: string }>();

  return {
    async getMe(uid): Promise<MeResponseData> {
      const user = users.get(uid);
      if (!user) return { needsSetup: true };
      const profile = profiles.get(uid)!;
      return {
        needsSetup: false,
        user,
        profile,
        plan: user.plan,
        privacy: user.privacy,
        notifications: user.notifications,
      };
    },

    async setupProfile({ uid, displayName, username, googlePictureUrl }) {
      if (users.has(uid)) {
        throw new AppError('already_setup', 'Account profile is already set up.', 409);
      }
      if (usernames.has(username)) {
        throw new AppError('username_taken', 'That username is already taken.', 409);
      }

      const now = new Date().toISOString();
      const user: UserDoc = {
        createdAt: now,
        lastActiveAt: now,
        status: 'active',
        deleteAt: null,
        plan: 'free',
        ageConfirmedAt: now,
        privacy: { ...DEFAULT_PRIVACY_SETTINGS },
        notifications: {
          ...DEFAULT_NOTIFICATION_SETTINGS,
          quietHours: { ...DEFAULT_NOTIFICATION_SETTINGS.quietHours },
        },
      };
      const profile: ProfileDoc = {
        displayName,
        username,
        photoUrl: sanitizeGooglePhotoUrl(googlePictureUrl),
        deleted: false,
      };

      usernames.set(username, { uid });
      users.set(uid, user);
      profiles.set(uid, profile);

      return {
        needsSetup: false,
        user,
        profile,
        plan: user.plan,
        privacy: user.privacy,
        notifications: user.notifications,
      };
    },

    async updateProfile(uid, patch) {
      const user = users.get(uid);
      const profile = profiles.get(uid);
      if (!user || !profile) {
        throw new AppError('not_found', 'Profile not found.', 404);
      }
      const next: ProfileDoc = {
        ...profile,
        ...(patch.displayName !== undefined ? { displayName: patch.displayName } : {}),
        ...(patch.photoUrl !== undefined ? { photoUrl: patch.photoUrl } : {}),
      };
      profiles.set(uid, next);
      return next;
    },

    async updatePrivacy(uid, patch: PrivacySettingsPatch): Promise<UserPrivacySettings> {
      const user = users.get(uid);
      if (!user) throw new AppError('not_found', 'Account not found.', 404);
      user.privacy = { ...user.privacy, ...patch };
      return user.privacy;
    },

    async updateNotifications(
      uid,
      patch: NotificationSettingsPatch
    ): Promise<UserNotificationSettings> {
      const user = users.get(uid);
      if (!user) throw new AppError('not_found', 'Account not found.', 404);
      user.notifications = {
        ...user.notifications,
        ...patch,
        quietHours: patch.quietHours ? { ...patch.quietHours } : user.notifications.quietHours,
      };
      return user.notifications;
    },
  };
}

test('sanitizeGooglePhotoUrl allows ONLY https://lh3.googleusercontent.com URLs', () => {
  assert.equal(
    sanitizeGooglePhotoUrl('https://lh3.googleusercontent.com/a/ACg8ocK123=s96-c'),
    'https://lh3.googleusercontent.com/a/ACg8ocK123=s96-c'
  );
  assert.equal(sanitizeGooglePhotoUrl('http://lh3.googleusercontent.com/a/123'), null);
  assert.equal(sanitizeGooglePhotoUrl('https://evil.example.com/a.jpg'), null);
  assert.equal(sanitizeGooglePhotoUrl('https://lh3.googleusercontent.com.evil.com/a.jpg'), null);
  assert.equal(sanitizeGooglePhotoUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeGooglePhotoUrl('data:image/png;base64,abc'), null);
  assert.equal(sanitizeGooglePhotoUrl('https://user:pass@lh3.googleusercontent.com/a'), null);
  assert.equal(sanitizeGooglePhotoUrl(null), null);
});

test('profile/privacy/notifications validators reject invalid inputs and unknown fields', () => {
  assert.throws(
    () =>
      validateProfileSetupInput({
        displayName: 'Lena',
        username: 'lenah',
        confirmAdult: false,
      }),
    (err: unknown) => err instanceof AppError && err.code === 'adult_required'
  );

  assert.throws(
    () =>
      validateProfileSetupInput({
        displayName: 'Lena',
        username: 'lenah',
        confirmAdult: 'true',
      }),
    (err: unknown) => err instanceof AppError && err.code === 'adult_required'
  );

  assert.throws(
    () =>
      validateProfileSetupInput({
        displayName: 'Lena',
        username: 'ab', // too short
        confirmAdult: true,
      }),
    (err: unknown) => err instanceof AppError && err.code === 'validation_error'
  );

  assert.throws(
    () =>
      validateProfileSetupInput({
        displayName: 'Lena',
        username: 'bad-name!',
        confirmAdult: true,
      }),
    (err: unknown) => err instanceof AppError && err.code === 'validation_error'
  );

  const okSetup = validateProfileSetupInput({
    displayName: '  Lena Hartmann  ',
    username: 'Lena_H99',
    confirmAdult: true,
  });
  assert.equal(okSetup.displayName, 'Lena Hartmann');
  assert.equal(okSetup.username, 'lena_h99');

  // Unknown fields rejected on profile/update, privacy, and notifications
  assert.throws(
    () => validateProfileUpdateInput({ displayName: 'Lena', plan: 'plus' }),
    (err: unknown) => err instanceof AppError && err.code === 'validation_error'
  );
  assert.throws(
    () => validatePrivacyPatch({ lastSeen: 'everyone', secretAdmin: true }),
    (err: unknown) => err instanceof AppError && err.code === 'validation_error'
  );
  assert.throws(
    () => validatePrivacyPatch({ lastSeen: 'friends_only' }),
    (err: unknown) => err instanceof AppError && err.code === 'validation_error'
  );
  assert.throws(
    () => validateNotificationsPatch({ messages: false, unknownFlag: true }),
    (err: unknown) => err instanceof AppError && err.code === 'validation_error'
  );
  assert.throws(
    () =>
      validateNotificationsPatch({
        quietHours: { on: true, start: '25:99', end: '07:00' },
      }),
    (err: unknown) => err instanceof AppError && err.code === 'validation_error'
  );
});

test('isContact queries at most 200 chats and allowsByPrivacySetting only queries for contacts', async () => {
  let queriedLimit = 0;
  let queryCount = 0;

  const mockStore = {
    async getMemberChats(_uid: string, maxDocs: number) {
      queryCount += 1;
      queriedLimit = maxDocs;
      return [
        { memberUids: ['u1', 'u3'] },
        { memberUids: ['u1', 'u2', 'u4'] },
      ];
    },
  };

  assert.equal(await isContact('u1', 'u2', mockStore), true);
  assert.equal(queriedLimit, CONTACTS_CHAT_QUERY_LIMIT);
  assert.equal(await isContact('u1', 'u9', mockStore), false);
  assert.equal(await isContact('u1', 'u1', mockStore), false);

  let contactCalls = 0;
  const spyContact = async (a: string, b: string) => {
    contactCalls += 1;
    return isContact(a, b, mockStore);
  };

  assert.equal(await allowsByPrivacySetting('everyone', 'u1', 'u9', spyContact), true);
  assert.equal(await allowsByPrivacySetting('nobody', 'u1', 'u2', spyContact), false);
  assert.equal(contactCalls, 0);

  assert.equal(await allowsByPrivacySetting('contacts', 'u1', 'u2', spyContact), true);
  assert.equal(await allowsByPrivacySetting('contacts', 'u1', 'u9', spyContact), false);
  assert.equal(contactCalls, 2);
  assert.ok(queryCount >= 2);
});

test('appearance localStorage helper handles valid values, corruption, and storage throws safely', () => {
  const mem = new Map<string, string>();
  const mockStorage: Storage = {
    length: 0,
    clear: () => mem.clear(),
    key: () => null,
    removeItem: (k) => void mem.delete(k),
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => void mem.set(k, v),
  };

  assert.deepEqual(loadAppearanceSettings(mockStorage), DEFAULT_APPEARANCE);

  const saved = saveAppearanceSettings(
    { theme: 'dark', textSize: 'lg', compactList: true, showSeenMarks: false },
    mockStorage
  );
  assert.equal(saved, true);
  assert.deepEqual(loadAppearanceSettings(mockStorage), {
    theme: 'dark',
    textSize: 'lg',
    compactList: true,
    showSeenMarks: false,
  });

  // Throwing storage never crashes
  const throwingStorage = {
    getItem() {
      throw new Error('QuotaExceeded');
    },
    setItem() {
      throw new Error('QuotaExceeded');
    },
  };
  assert.deepEqual(loadAppearanceSettings(throwingStorage), DEFAULT_APPEARANCE);
  assert.equal(saveAppearanceSettings(DEFAULT_APPEARANCE, throwingStorage), false);
});

test('Task 3 profile/privacy/notifications HTTP routes enforce auth, setup transaction, uniqueness, and strict fields', async () => {
  const store = createInMemoryProfileStore();

  const app = express();
  app.use(express.json({ limit: '100kb' }));
  app.use(
    '/api',
    createProfileRouter({
      store,
      authMiddleware: (req, _res, next) => {
        const uid = req.header('x-test-uid');
        if (!uid) {
          next(new AppError('unauthenticated', 'Missing auth.', 401));
          return;
        }
        const authReq = req as AuthenticatedRequest;
        authReq.uid = uid;
        authReq.user = {
          uid,
          email: `${uid}@example.com`,
          emailVerified: true,
          name: 'Test User',
          picture: req.header('x-test-picture') ?? null,
        };
        next();
      },
    })
  );
  app.use(errorHandler);

  const server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Unauthenticated rejected
    const unauth = await fetch(`${baseUrl}/api/me`);
    assert.equal(unauth.status, 401);

    // 2. First call to GET /api/me returns needsSetup: true
    const meBefore = await fetch(`${baseUrl}/api/me`, {
      headers: { 'x-test-uid': 'uid-1' },
    });
    assert.equal(meBefore.status, 200);
    assert.deepEqual(await meBefore.json(), { ok: true, data: { needsSetup: true } });

    // 3. Setup without confirmAdult === true returns adult_required
    const minorRes = await fetch(`${baseUrl}/api/profile/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-uid': 'uid-1' },
      body: JSON.stringify({ displayName: 'Lena', username: 'lenah', confirmAdult: false }),
    });
    assert.equal(minorRes.status, 400);
    assert.equal(((await minorRes.json()) as { code: string }).code, 'adult_required');

    // 4. Valid setup saves lowercase username and strips untrusted photoUrl
    const setupOk = await fetch(`${baseUrl}/api/profile/setup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-uid': 'uid-1',
        'x-test-picture': 'https://lh3.googleusercontent.com/a/valid-photo',
      },
      body: JSON.stringify({ displayName: 'Lena Hartmann', username: 'LenaH', confirmAdult: true }),
    });
    assert.equal(setupOk.status, 201);
    const setupJson = (await setupOk.json()) as {
      ok: boolean;
      data: Extract<MeResponseData, { needsSetup: false }>;
    };
    assert.equal(setupJson.ok, true);
    assert.equal(setupJson.data.plan, 'free');
    assert.equal(setupJson.data.profile.username, 'lenah');
    assert.equal(
      setupJson.data.profile.photoUrl,
      'https://lh3.googleusercontent.com/a/valid-photo'
    );

    // 5. Second setup call for same user returns already_setup
    const setupAgain = await fetch(`${baseUrl}/api/profile/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-uid': 'uid-1' },
      body: JSON.stringify({ displayName: 'Lena', username: 'other_name', confirmAdult: true }),
    });
    assert.equal(setupAgain.status, 409);
    assert.equal(((await setupAgain.json()) as { code: string }).code, 'already_setup');

    // 6. Another user claiming same username gets username_taken
    const taken = await fetch(`${baseUrl}/api/profile/setup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-uid': 'uid-2',
        'x-test-picture': 'https://untrusted.example.com/pic.png',
      },
      body: JSON.stringify({ displayName: 'Other', username: 'LENAH', confirmAdult: true }),
    });
    assert.equal(taken.status, 409);
    assert.equal(((await taken.json()) as { code: string }).code, 'username_taken');

    // 7. uid-2 with untrusted photoUrl gets photoUrl: null
    const setup2 = await fetch(`${baseUrl}/api/profile/setup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-uid': 'uid-2',
        'x-test-picture': 'https://untrusted.example.com/pic.png',
      },
      body: JSON.stringify({ displayName: 'Daniel', username: 'daniel_o', confirmAdult: true }),
    });
    assert.equal(setup2.status, 201);
    const setup2Json = (await setup2.json()) as {
      data: Extract<MeResponseData, { needsSetup: false }>;
    };
    assert.equal(setup2Json.data.profile.photoUrl, null);

    // 8. Profile update works and rejects unknown fields
    const badUpdate = await fetch(`${baseUrl}/api/profile/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-uid': 'uid-1' },
      body: JSON.stringify({ displayName: 'Lena H.', username: 'hacked' }),
    });
    assert.equal(badUpdate.status, 400);

    const okUpdate = await fetch(`${baseUrl}/api/profile/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-uid': 'uid-1' },
      body: JSON.stringify({ displayName: 'Lena H.', photoUrl: null }),
    });
    assert.equal(okUpdate.status, 200);
    const okUpdateJson = (await okUpdate.json()) as { data: { profile: ProfileDoc } };
    assert.equal(okUpdateJson.data.profile.displayName, 'Lena H.');
    assert.equal(okUpdateJson.data.profile.photoUrl, null);

    // 9. Privacy & notifications updates accept valid enums and reject unknown fields
    const badPrivacy = await fetch(`${baseUrl}/api/settings/privacy`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-uid': 'uid-1' },
      body: JSON.stringify({ lastSeen: 'nobody', extra: 1 }),
    });
    assert.equal(badPrivacy.status, 400);

    const okPrivacy = await fetch(`${baseUrl}/api/settings/privacy`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-uid': 'uid-1' },
      body: JSON.stringify({ lastSeen: 'nobody', aisJoinMyChats: 'auto_favourites' }),
    });
    assert.equal(okPrivacy.status, 200);
    const okPrivacyJson = (await okPrivacy.json()) as { data: { privacy: UserPrivacySettings } };
    assert.equal(okPrivacyJson.data.privacy.lastSeen, 'nobody');
    assert.equal(okPrivacyJson.data.privacy.aisJoinMyChats, 'auto_favourites');

    const okNotif = await fetch(`${baseUrl}/api/settings/notifications`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-uid': 'uid-1' },
      body: JSON.stringify({
        paused: true,
        quietHours: { on: true, start: '23:00', end: '06:30' },
      }),
    });
    assert.equal(okNotif.status, 200);
    const okNotifJson = (await okNotif.json()) as {
      data: { notifications: UserNotificationSettings };
    };
    assert.equal(okNotifJson.data.notifications.paused, true);
    assert.deepEqual(okNotifJson.data.notifications.quietHours, {
      on: true,
      start: '23:00',
      end: '06:30',
    });

    // 10. GET /api/me now returns full hydrated user/profile/plan/privacy/notifications
    const meAfter = await fetch(`${baseUrl}/api/me`, {
      headers: { 'x-test-uid': 'uid-1' },
    });
    assert.equal(meAfter.status, 200);
    const meAfterJson = (await meAfter.json()) as {
      data: Extract<MeResponseData, { needsSetup: false }>;
    };
    assert.equal(meAfterJson.data.needsSetup, false);
    assert.equal(meAfterJson.data.profile.displayName, 'Lena H.');
    assert.equal(meAfterJson.data.privacy.lastSeen, 'nobody');
    assert.equal(meAfterJson.data.notifications.paused, true);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
