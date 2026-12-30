import React from 'react';

interface BrandLogoProps {
  compact?: boolean;
  className?: string;
}

export const OpenexMark: React.FC<{ className?: string }> = ({ className = 'h-6 w-6' }) => (
  <svg
    viewBox="0 0 32 32"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <circle cx="16" cy="16" r="13" fill="#059669" />
    <path
      d="M16 7.5C20.6944 7.5 24.5 11.3056 24.5 16C24.5 17.61 24.0518 19.1156 23.273 20.398L20.5 17.625C20.822 17.125 21 16.582 21 16C21 13.2386 18.7614 11 16 11C13.2386 11 11 13.2386 11 16C11 16.582 11.178 17.125 11.5 17.625L8.727 20.398C7.9482 19.1156 7.5 17.61 7.5 16C7.5 11.3056 11.3056 7.5 16 7.5Z"
      fill="white"
    />
    <path
      d="M16 15.25L20.4 22.8H11.6L16 15.25Z"
      fill="white"
      fillOpacity="0.92"
    />
  </svg>
);

export const BrandLogo: React.FC<BrandLogoProps> = ({ compact = false, className = '' }) => (
  <div className={`inline-flex items-center gap-2.5 select-none ${className}`}>
    <OpenexMark className={compact ? 'h-7 w-7 shrink-0' : 'h-6 w-6 shrink-0'} />
    {!compact && (
      <span className="font-display text-[17px] font-bold tracking-[-0.025em] text-zinc-900 dark:text-zinc-50 whitespace-nowrap shrink-0">
        Openex
      </span>
    )}
  </div>
);
