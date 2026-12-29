import React from 'react';

interface BrandMarkProps {
  className?: string;
}

/** Flat geometric pulse mark for Jorbites Status. */
export default function BrandMark({ className = 'h-8 w-8' }: BrandMarkProps) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <rect width="32" height="32" rx="8" fill="#19191b" />
      <rect
        x="0.5"
        y="0.5"
        width="31"
        height="31"
        rx="7.5"
        stroke="#ededed"
        strokeOpacity="0.1"
        strokeWidth="1"
      />
      <path
        d="M7 16.5H11.5L14 10.5L17.5 21.5L20 16.5H25"
        stroke="#C5F0A4"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
