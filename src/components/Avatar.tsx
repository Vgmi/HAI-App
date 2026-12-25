import React, { useEffect, useRef, useState } from 'react';
import type { AvatarPattern } from '../types/hai';
import { useSignedMediaUrl } from './SignedMediaImage';

interface AvatarProps {
  name: string;
  src?: string;
  mediaId?: string | null;
  mediaChatId?: string | null;
  initials?: string;
  isAi?: boolean;
  pattern?: AvatarPattern;
  limitRing?: boolean;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

const SIZE_MAP = {
  xs: { box: 'w-6 h-6', text: 'text-[10px]', badge: 'text-[7px] px-1 py-[1px] -bottom-0.5 -right-0.5' },
  sm: { box: 'w-8 h-8', text: 'text-xs', badge: 'text-[8px] px-1 py-[1px] -bottom-0.5 -right-0.5' },
  md: { box: 'w-10 h-10', text: 'text-xs', badge: 'text-[8.5px] px-1 py-[1px] -bottom-0.5 -right-0.5' },
  lg: { box: 'w-[50px] h-[50px]', text: 'text-sm', badge: 'text-[9px] px-1.5 py-[1px] -bottom-0.5 -right-0.5' },
  xl: { box: 'w-14 h-14', text: 'text-base', badge: 'text-[10px] px-1.5 py-[1px] -bottom-0.5 -right-0.5' },
};

function AiTextureSvg({ pattern = 'atlas' }: { pattern?: AvatarPattern }) {
  switch (pattern) {
    case 'atlas':
      return (
        <svg viewBox="0 0 64 64" className="w-full h-full" aria-hidden="true">
          <rect width="64" height="64" fill="#E6E7EB" />
          <g stroke="#CFD2D8" strokeWidth="1.5">
            {Array.from({ length: 18 }).map((_, i) => (
              <line key={i} x1={-16 + i * 6} y1="0" x2={24 + i * 6} y2="64" />
            ))}
          </g>
        </svg>
      );
    case 'orbit':
      return (
        <svg viewBox="0 0 64 64" className="w-full h-full" aria-hidden="true">
          <rect width="64" height="64" fill="#1D1E22" />
          <g stroke="#34363D" strokeWidth="1.4">
            {Array.from({ length: 20 }).map((_, i) => (
              <line key={i} x1={-20 + i * 5} y1="64" x2={28 + i * 5} y2="0" />
            ))}
          </g>
        </svg>
      );
    case 'pixel':
      return (
        <svg viewBox="0 0 64 64" className="w-full h-full" aria-hidden="true">
          <defs>
            <radialGradient id="pxGrad" cx="35%" cy="30%" r="70%">
              <stop offset="0%" stopColor="#63666D" />
              <stop offset="100%" stopColor="#26282C" />
            </radialGradient>
          </defs>
          <rect width="64" height="64" fill="url(#pxGrad)" />
          <g fill="#FFFFFF" fillOpacity="0.08">
            <rect x="8" y="8" width="12" height="12" />
            <rect x="28" y="16" width="12" height="12" />
            <rect x="44" y="34" width="12" height="12" />
            <rect x="14" y="40" width="12" height="12" />
          </g>
        </svg>
      );
    case 'quill':
      return (
        <svg viewBox="0 0 64 64" className="w-full h-full" aria-hidden="true">
          <rect width="64" height="64" fill="#D9DBDF" />
          <g stroke="#B8BCC4" strokeWidth="1.2">
            {Array.from({ length: 12 }).map((_, i) => (
              <line key={`h-${i}`} x1="0" y1={i * 6} x2="64" y2={i * 6} />
            ))}
          </g>
        </svg>
      );
    case 'ledger':
      return (
        <svg viewBox="0 0 64 64" className="w-full h-full" aria-hidden="true">
          <rect width="64" height="64" fill="#C7CAD1" />
          <g stroke="#A4A8B2" strokeWidth="1">
            {Array.from({ length: 8 }).map((_, i) => (
              <React.Fragment key={i}>
                <line x1={i * 8} y1="0" x2={i * 8} y2="64" />
                <line x1="0" y1={i * 8} x2="64" y2={i * 8} />
              </React.Fragment>
            ))}
          </g>
        </svg>
      );
    case 'sage':
      return (
        <svg viewBox="0 0 64 64" className="w-full h-full" aria-hidden="true">
          <rect width="64" height="64" fill="#2A2D32" />
          <circle cx="32" cy="32" r="10" fill="none" stroke="#50555E" strokeWidth="1.5" />
          <circle cx="32" cy="32" r="20" fill="none" stroke="#40444C" strokeWidth="1.5" />
          <circle cx="32" cy="32" r="29" fill="none" stroke="#35383F" strokeWidth="1.5" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 64 64" className="w-full h-full" aria-hidden="true">
          <rect width="64" height="64" fill="#3B3E45" />
          <circle cx="32" cy="32" r="16" fill="none" stroke="#6B707A" strokeWidth="1.5" />
        </svg>
      );
  }
}

export function AiTag({
  className = '',
  size = 'sm',
}: {
  className?: string;
  size?: 'xs' | 'sm';
}) {
  return (
    <span
      className={`inline-flex items-center justify-center rounded-[4px] bg-[var(--ink)] text-[var(--ink-fg)] font-semibold leading-none tracking-tight select-none shrink-0 ${
        size === 'xs' ? 'text-[9px] px-1 py-[2px]' : 'text-[10px] px-1.5 py-[2.5px]'
      } ${className}`}
    >
      AI
    </span>
  );
}

export const Avatar: React.FC<AvatarProps> = ({
  name,
  src,
  mediaId = null,
  mediaChatId = null,
  initials,
  isAi = false,
  pattern,
  limitRing = false,
  size = 'lg',
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [src, mediaId]);

  useEffect(() => {
    if (!mediaId || isAi) return;
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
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
      { rootMargin: '80px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [mediaId, isAi]);

  const { url: signedAvatarUrl } = useSignedMediaUrl(mediaId, mediaChatId, Boolean(mediaId && !isAi && visible));
  const resolvedSrc = signedAvatarUrl || src;

  const spec = SIZE_MAP[size];
  const computedInitials =
    initials ||
    name
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('');

  return (
    <div
      ref={containerRef}
      className={`relative inline-flex shrink-0 items-center justify-center select-none ${spec.box} ${className}`}
    >
      <div
        className={`w-full h-full rounded-full overflow-hidden flex items-center justify-center ${
          limitRing
            ? 'ring-2 ring-[var(--warn)] ring-offset-2 ring-offset-[var(--bg)]'
            : ''
        } ${!resolvedSrc && !isAi ? 'bg-[var(--fill)] text-[var(--fg)] font-semibold' : ''}`}
      >
        {isAi ? (
          <AiTextureSvg pattern={pattern} />
        ) : resolvedSrc && !imgFailed ? (
          <img
            src={resolvedSrc}
            alt={name}
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover"
          />
        ) : (
          <span className={`${spec.text} tracking-tight`}>{computedInitials}</span>
        )}
      </div>

      {isAi && (
        <span
          aria-hidden="true"
          className={`absolute rounded-[4px] bg-[var(--ink)] text-[var(--ink-fg)] font-bold leading-none ring-[1.5px] ring-[var(--bg)] ${spec.badge}`}
        >
          AI
        </span>
      )}
    </div>
  );
};
