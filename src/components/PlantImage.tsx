import React, { useState } from 'react';

type PlantImageProps = Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'src' | 'onError'> & {
  src?: string | null;
  invalidLabel?: string;
};

function PlantImageSource({ src, alt, className, invalidLabel, ...props }: PlantImageProps) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return (
      <span
        className={`grid place-items-center bg-[#F3EFE4] text-[#5C3D24] ${className ?? ''}`}
        aria-hidden={!invalidLabel}
      >
        {invalidLabel ?? (
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <path d="M12 21v-8m0 3C6 16 4 12 4 7c5 0 8 2 8 7m0-1c0-5 3-8 8-9 0 6-2 10-8 10" />
          </svg>
        )}
      </span>
    );
  }
  return <img {...props} src={src} alt={alt} className={className} decoding="async" onError={() => setFailed(true)} />;
}

export function PlantImage({ src, ...props }: PlantImageProps) {
  const normalized = src?.trim();
  return <PlantImageSource key={normalized} src={normalized} {...props} />;
}
