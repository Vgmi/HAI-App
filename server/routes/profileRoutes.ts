import express from 'express';
import type { NextFunction, RequestHandler, Response } from 'express';
import type {
  MeResponseData,
  MediaDoc,
  NotificationSettingsPatch,
  PrivacySettingsPatch,
  ProfileDoc,
  UserDoc,
  UserNotificationSettings,
  UserPrivacySettings,
} from '../../src/types';
import { requireAuth, type AuthenticatedRequest } from '../lib/auth';
import { AppError } from '../lib/errors';
import { db } from '../lib/firebaseAdmin';
import { getEnvStorageClient } from '../lib/s3Storage';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  DEFAULT_PRIVACY_SETTINGS,
  sanitizeGooglePhotoUrl,
  validateNotificationsPatch,
  validatePrivacyPatch,
  validateProfileSetupInput,
  validateProfileUpdateInput,
} from '../lib/profileValidation';

export interface ProfileStore {
  getMe(uid: string): Promise<MeResponseData>;
  setupProfile(input: {
    uid: string;
    displayName: string;
    username: string;
    googlePictureUrl: string | null;
    tz?: string;
  }): Promise<Extract<MeResponseData, { needsSetup: false }>>;
  updateProfile(
    uid: string,
    patch: { displayName?: string; photoUrl?: string | null }
  ): Promise<ProfileDoc>;
  updatePrivacy(uid: string, patch: PrivacySettingsPatch): Promise<UserPrivacySettings>;
  updateNotifications(
    uid: string,
    patch: NotificationSettingsPatch
  ): Promise<UserNotificationSettings>;
}

function normalizePrivacy(raw: Partial<UserPrivacySettings> | undefined): UserPrivacySettings {
  return {
    ...DEFAULT_PRIVACY_SETTINGS,
    ...(raw ?? {}),
  };
}

function normalizeNotifications(
  raw: Partial<UserNotificationSettings> | undefined
): UserNotificationSettings {
  return {
    ...DEFAULT_NOTIFICATION_SETTINGS,
    ...(raw ?? {}),
    quietHours: {
      ...DEFAULT_NOTIFICATION_SETTINGS.quietHours,
      ...(raw?.quietHours ?? {}),
    },
  };
}

function isFirestorePermissionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; message?: unknown };
  return (
    e.code === 7 ||
    e.code === 'permission-denied' ||
    (typeof e.message === 'string' && e.message.includes('PERMISSION_DENIED'))
  );
}

function mapStoreError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  if (isFirestorePermissionError(err)) {
    return new AppError(
      'ERR_SYNC_503',
      'Server Firestore access is not yet granted for this project.',
      503
    );
  }
  return new AppError('ERR_SYNC_503', 'Could not complete profile operation.', 503);
}

export const firestoreProfileStore: ProfileStore = {
  async getMe(uid: string): Promise<MeResponseData> {
    const userRef = db.collection('users').doc(uid);
    const profileRef = db.collection('profiles').doc(uid);
    const [userSnap, profileSnap] = await Promise.all([userRef.get(), profileRef.get()]);

    if (!userSnap.exists) {
      return { needsSetup: true };
    }

    const userData = userSnap.data() as UserDoc;
    const privacy = normalizePrivacy(userData.privacy);
    const notifications = normalizeNotifications(userData.notifications);
    const user: UserDoc = {
      ...userData,
      plan: userData.plan ?? 'free',
      status: userData.status ?? 'active',
      deleteAt: userData.deleteAt ?? null,
      ageConfirmedAt: userData.ageConfirmedAt ?? null,
      tz: userData.tz || 'UTC',
      privacy,
      notifications,
    };

    const profile: ProfileDoc = profileSnap.exists
      ? (profileSnap.data() as ProfileDoc)
      : {
          displayName: 'HAI Member',
          username: `user_${uid.slice(0, 8).toLowerCase()}`,
          photoUrl: null,
          deleted: false,
        };

    return {
      needsSetup: false,
      user,
      profile,
      plan: user.plan,
      privacy,
      notifications,
    };
  },

  async setupProfile({ uid, displayName, username, googlePictureUrl, tz }) {
    const now = new Date().toISOString();
    const userRef = db.collection('users').doc(uid);
    const profileRef = db.collection('profiles').doc(uid);
    const usernameRef = db.collection('usernames').doc(username);
    const safePhotoUrl = sanitizeGooglePhotoUrl(googlePictureUrl);

    const newUser: UserDoc = {
      createdAt: now,
      lastActiveAt: now,
      status: 'active',
      deleteAt: null,
      plan: 'free',
      ageConfirmedAt: now,
      tz: tz || 'UTC',
      privacy: { ...DEFAULT_PRIVACY_SETTINGS },
      notifications: {
        ...DEFAULT_NOTIFICATION_SETTINGS,
        quietHours: { ...DEFAULT_NOTIFICATION_SETTINGS.quietHours },
      },
    };

    const newProfile: ProfileDoc = {
      displayName,
      username,
      photoUrl: safePhotoUrl,
      deleted: false,
    };

    await db.runTransaction(async (tx) => {
      const [existingUser, existingUsername] = await Promise.all([
        tx.get(userRef),
        tx.get(usernameRef),
      ]);

      if (existingUser.exists) {
        throw new AppError('already_setup', 'Account profile is already set up.', 409);
      }
      if (existingUsername.exists) {
        throw new AppError('username_taken', 'That username is already taken.', 409);
      }

      tx.create(usernameRef, { uid });
      tx.create(userRef, newUser);
      tx.create(profileRef, newProfile);
    });

    return {
      needsSetup: false,
      user: newUser,
      profile: newProfile,
      plan: newUser.plan,
      privacy: newUser.privacy,
      notifications: newUser.notifications,
    };
  },

  async updateProfile(uid, patch) {
    const userRef = db.collection('users').doc(uid);
    const profileRef = db.collection('profiles').doc(uid);
    const now = new Date().toISOString();

    const { updatedProfile, oldAvatarObjectKey } = await db.runTransaction(async (tx) => {
      const [userSnap, profileSnap] = await Promise.all([tx.get(userRef), tx.get(profileRef)]);
      if (!userSnap.exists || !profileSnap.exists) {
        throw new AppError('not_found', 'Profile not found. Complete first-run setup first.', 404);
      }

      const currentProfile = profileSnap.data() as ProfileDoc;
      let removedObjectKey: string | null = null;
      const clearingAvatar = patch.photoUrl === null && Boolean(currentProfile.avatarMediaId);
      if (clearingAvatar && currentProfile.avatarMediaId) {
        const oldMediaRef = db.collection('media').doc(currentProfile.avatarMediaId);
        const oldMediaSnap = await tx.get(oldMediaRef);
        if (oldMediaSnap.exists) {
          const oldMedia = oldMediaSnap.data() as MediaDoc;
          if (oldMedia.ownerId === uid) {
            removedObjectKey = oldMedia.objectKey;
            tx.delete(oldMediaRef);
          }
        }
      }

      const nextProfile: ProfileDoc = {
        ...currentProfile,
        ...(patch.displayName !== undefined ? { displayName: patch.displayName } : {}),
        ...(patch.photoUrl !== undefined ? { photoUrl: patch.photoUrl } : {}),
        ...(patch.photoUrl === null ? { avatarMediaId: null } : {}),
      };

      tx.update(profileRef, {
        ...(patch.displayName !== undefined ? { displayName: patch.displayName } : {}),
        ...(patch.photoUrl !== undefined ? { photoUrl: patch.photoUrl } : {}),
        ...(patch.photoUrl === null ? { avatarMediaId: null } : {}),
      });
      tx.update(userRef, { lastActiveAt: now });
      return { updatedProfile: nextProfile, oldAvatarObjectKey: removedObjectKey };
    });

    if (oldAvatarObjectKey) {
      const storage = getEnvStorageClient();
      if (storage) {
        await storage.deleteObject({ key: oldAvatarObjectKey }).catch(() => {});
      }
    }

    return updatedProfile;
  },

  async updatePrivacy(uid, patch) {
    const userRef = db.collection('users').doc(uid);
    const now = new Date().toISOString();

    return db.runTransaction(async (tx) => {
      const userSnap = await tx.get(userRef);
      if (!userSnap.exists) {
        throw new AppError('not_found', 'Account not found. Complete first-run setup first.', 404);
      }
      const userData = userSnap.data() as UserDoc;
      const nextPrivacy: UserPrivacySettings = {
        ...normalizePrivacy(userData.privacy),
        ...patch,
      };
      tx.update(userRef, {
        privacy: nextPrivacy,
        lastActiveAt: now,
      });
      return nextPrivacy;
    });
  },

  async updateNotifications(uid, patch) {
    const userRef = db.collection('users').doc(uid);
    const now = new Date().toISOString();

    return db.runTransaction(async (tx) => {
      const userSnap = await tx.get(userRef);
      if (!userSnap.exists) {
        throw new AppError('not_found', 'Account not found. Complete first-run setup first.', 404);
      }
      const userData = userSnap.data() as UserDoc;
      const current = normalizeNotifications(userData.notifications);
      const nextNotifications: UserNotificationSettings = {
        ...current,
        ...patch,
        quietHours: patch.quietHours ? { ...patch.quietHours } : current.quietHours,
      };
      tx.update(userRef, {
        notifications: nextNotifications,
        lastActiveAt: now,
      });
      return nextNotifications;
    });
  },
};

export interface ProfileRouterDeps {
  store?: ProfileStore;
  authMiddleware?: RequestHandler;
}

export function createProfileRouter(deps: ProfileRouterDeps = {}): express.Router {
  const router = express.Router();
  const store = deps.store ?? firestoreProfileStore;
  const authMiddleware = deps.authMiddleware ?? requireAuth;

  router.get(
    '/me',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        if (!req.uid) {
          throw new AppError('unauthenticated', 'Sign in required.', 401);
        }
        const data = await store.getMe(req.uid);
        res.json({ ok: true, data });
      } catch (err) {
        next(mapStoreError(err));
      }
    }
  );

  router.post(
    '/profile/setup',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        if (!req.uid) {
          throw new AppError('unauthenticated', 'Sign in required.', 401);
        }
        const validated = validateProfileSetupInput(req.body);
        const data = await store.setupProfile({
          uid: req.uid,
          displayName: validated.displayName,
          username: validated.username,
          googlePictureUrl: req.user?.picture ?? null,
          tz: validated.tz,
        });
        res.status(201).json({ ok: true, data });
      } catch (err) {
        next(mapStoreError(err));
      }
    }
  );

  router.post(
    '/profile/update',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        if (!req.uid) {
          throw new AppError('unauthenticated', 'Sign in required.', 401);
        }
        const patch = validateProfileUpdateInput(req.body);
        const profile = await store.updateProfile(req.uid, patch);
        res.json({ ok: true, data: { profile } });
      } catch (err) {
        next(mapStoreError(err));
      }
    }
  );

  router.post(
    '/settings/privacy',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        if (!req.uid) {
          throw new AppError('unauthenticated', 'Sign in required.', 401);
        }
        const patch = validatePrivacyPatch(req.body);
        const privacy = await store.updatePrivacy(req.uid, patch);
        res.json({ ok: true, data: { privacy } });
      } catch (err) {
        next(mapStoreError(err));
      }
    }
  );

  router.post(
    '/settings/notifications',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        if (!req.uid) {
          throw new AppError('unauthenticated', 'Sign in required.', 401);
        }
        const patch = validateNotificationsPatch(req.body);
        const notifications = await store.updateNotifications(req.uid, patch);
        res.json({ ok: true, data: { notifications } });
      } catch (err) {
        next(mapStoreError(err));
      }
    }
  );

  return router;
}
