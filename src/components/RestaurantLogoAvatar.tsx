import { useEffect, useState } from 'react';

const SAFE_LOGO_RE =
  /^(?:\/[a-zA-Z0-9._\-/]+|https:\/\/[^\s<>"]+|data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+)$/i;

export function isSafeRestaurantLogoSrc(src?: string | null): src is string {
  if (!src) return false;
  const trimmed = src.trim();
  if (!trimmed || trimmed.length > 600_000) return false;
  return SAFE_LOGO_RE.test(trimmed);
}

export function getRestaurantInitials(name?: string | null): string {
  const clean = (name || 'RM').trim();
  if (!clean) return 'RM';
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0] || ''}${words[1][0] || ''}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

export function RestaurantLogoAvatar({
  logoUrl,
  name,
  sizeClass = 'w-9 h-9',
  roundedClass = 'rounded-xl',
  textClass = 'text-xs',
  fallbackClassName = 'bg-[#FF8738]/15 text-[#FF8738] border border-[#FF8738]/30',
  testId,
}: {
  logoUrl?: string | null;
  name?: string | null;
  sizeClass?: string;
  roundedClass?: string;
  textClass?: string;
  fallbackClassName?: string;
  testId?: string;
}) {
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    setBroken(false);
  }, [logoUrl]);

  if (!broken && isSafeRestaurantLogoSrc(logoUrl)) {
    return (
      <div
        data-testid={testId}
        className={`${sizeClass} ${roundedClass} bg-white border border-slate-200 dark:border-slate-700 overflow-hidden flex items-center justify-center shrink-0 p-0.5`}
      >
        <img
          src={logoUrl.trim()}
          alt={name ? `Logo ${name}` : 'Logo du restaurant'}
          referrerPolicy="no-referrer"
          onError={() => setBroken(true)}
          className="w-full h-full object-contain"
        />
      </div>
    );
  }

  return (
    <div
      data-testid={testId ? `${testId}-fallback` : undefined}
      aria-hidden="true"
      className={`${sizeClass} ${roundedClass} ${fallbackClassName} flex items-center justify-center font-extrabold ${textClass} shrink-0 select-none`}
    >
      {getRestaurantInitials(name)}
    </div>
  );
}
