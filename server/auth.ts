export {
  getFirebaseAppletConfig as getFirebaseConfig,
  type FirebaseAppletConfig,
} from './lib/firebaseAdmin';
export {
  requireAuth,
  requireAuth as requireFirebaseAuth,
  requireTickSecret,
  type AuthenticatedRequest,
} from './lib/auth';
