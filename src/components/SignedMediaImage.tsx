import React, { useEffect, useRef, useState } from 'react';
import { ImageOff, Loader2, X } from 'lucide-react';
import { getSignedMediaUrlApi } from '../lib/apiClient';

interface CachedSignedUrl {
  url: string;
  expiresAtMs: number;
}

const signedUrlCache = new Map<string, CachedSignedUrl>();
const inFlightRequests = new Map<string, Promise<string | null>>();

function isSafeMediaImageUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:') return true;
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function resolveSignedUrl(mediaId: string, chatId?: string | null): Promise<string | null> {
  const cacheKey = `${mediaId}:${chatId || ''}`;
  const now = Date.now();
  const cached = signedUrlCache.get(cacheKey);
  // Refresh 30s before the 5-minute TTL expires
  if (cached && cached.expiresAtMs - now > 30_000) {
    return cached.url;
  }

  const existing = inFlightRequests.get(cacheKey);
  if (existing) return existing;

  const promise = (async () => {
    try {
      const res = await getSignedMediaUrlApi(mediaId, chatId);
      if (!res.ok || !res.data?.url || !isSafeMediaImageUrl(res.data.url)) {
        return null;
      }
      const expiresAtMs = Date.parse(res.data.expiresAt) || now + 240_000;
      signedUrlCache.set(cacheKey, { url: res.data.url, expiresAtMs });
      return res.data.url;
    } catch {
      return null;
    } finally {
      inFlightRequests.delete(cacheKey);
    }
  })();

  inFlightRequests.set(cacheKey, promise);
  return promise;
}

export function useSignedMediaUrl(
  mediaId: string | null | undefined,
  chatId: string | null | undefined,
  enabled: boolean
): { url: string | null; loading: boolean; error: boolean } {
  const [url, setUrl] = useState<string | null>(() => {
    if (!mediaId) return null;
    const cached = signedUrlCache.get(`${mediaId}:${chatId || ''}`);
    if (cached && cached.expiresAtMs - Date.now() > 30_000) return cached.url;
    return null;
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!mediaId || !enabled) return;
    const cacheKey = `${mediaId}:${chatId || ''}`;
    const cached = signedUrlCache.get(cacheKey);
    if (cached && cached.expiresAtMs - Date.now() > 30_000) {
      setUrl(cached.url);
      setError(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(false);

    void resolveSignedUrl(mediaId, chatId).then((resolved) => {
      if (cancelled) return;
      setLoading(false);
      if (resolved) {
        setUrl(resolved);
        setError(false);
      } else {
        setError(true);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [mediaId, chatId, enabled]);

  return { url, loading, error };
}

interface SignedMediaImageProps {
  mediaId: string;
  w: number;
  h: number;
  chatId?: string;
  alt?: string;
}

/**
 * Renders a private chat image block. Uses IntersectionObserver so GET /api/media/:id/url
 * is called ONLY when the image scrolls onto screen (never for off-screen messages).
 */
export const SignedMediaImage: React.FC<SignedMediaImageProps> = ({
  mediaId,
  w,
  h,
  chatId,
  alt,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '120px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [mediaId]);

  const { url, loading, error } = useSignedMediaUrl(mediaId, chatId, visible);

  const safeW = w > 0 ? w : 400;
  const safeH = h > 0 ? h : 300;
  const aspectRatio = `${safeW} / ${safeH}`;

  return (
    <>
      <div
        ref={containerRef}
        className="mt-1.5 overflow-hidden rounded-[12px] border border-[var(--line)] bg-[var(--fill)] max-w-[320px] sm:max-w-[360px]"
        style={{ aspectRatio }}
      >
        {url ? (
          <button
            type="button"
            onClick={() => setLightboxOpen(true)}
            aria-label={alt ? `View image: ${alt}` : 'View image full size'}
            className="block w-full h-full cursor-pointer focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
          >
            <img
              src={url}
              alt={alt || 'Shared photo'}
              loading="lazy"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          </button>
        ) : error ? (
          <div className="w-full h-full min-h-[120px] flex flex-col items-center justify-center gap-1.5 px-4 text-[var(--fg3)]">
            <ImageOff className="w-5 h-5" />
            <span className="text-[12px]">Image unavailable</span>
          </div>
        ) : (
          <div className="w-full h-full min-h-[120px] flex items-center justify-center text-[var(--fg3)]">
            {loading && <Loader2 className="w-4 h-4 animate-spin" />}
          </div>
        )}
      </div>

      {lightboxOpen && url && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Image preview"
          onClick={() => setLightboxOpen(false)}
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <button
            type="button"
            onClick={() => setLightboxOpen(false)}
            aria-label="Close image preview"
            className="absolute top-4 right-4 w-9 h-9 rounded-full bg-black/60 text-white flex items-center justify-center hover:bg-black/80 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={url}
            alt={alt || 'Shared photo'}
            referrerPolicy="no-referrer"
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-[88vh] rounded-[12px] object-contain shadow-2xl"
          />
        </div>
      )}
    </>
  );
};
