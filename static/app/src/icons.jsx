import React from 'react';

const baseProps = {
  width: 16,
  height: 16,
  viewBox: '0 0 16 16',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.6,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': 'true'
};

export function CheckCircleIcon({ className }) {
  return (
    <svg {...baseProps} className={className}>
      <circle cx="8" cy="8" r="6.2" />
      <path d="M5.4 8.1 7.2 9.9 10.8 6.2" />
    </svg>
  );
}

export function AlertTriangleIcon({ className }) {
  return (
    <svg {...baseProps} className={className}>
      <path d="M8 2.2 14.1 13.1a.7.7 0 0 1-.6 1H2.5a.7.7 0 0 1-.6-1L8 2.2Z" />
      <path d="M8 6.2v3.3" />
      <circle cx="8" cy="11.7" r="0.6" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function ErrorCircleIcon({ className }) {
  return (
    <svg {...baseProps} className={className}>
      <circle cx="8" cy="8" r="6.2" />
      <path d="M10.1 5.9 5.9 10.1M5.9 5.9l4.2 4.2" />
    </svg>
  );
}

export function RefreshIcon({ className }) {
  return (
    <svg {...baseProps} className={className}>
      <path d="M13.5 8a5.5 5.5 0 1 1-1.4-3.7" />
      <path d="M13.6 2.6v2.7h-2.7" />
    </svg>
  );
}

export function ExternalLinkIcon({ className }) {
  return (
    <svg {...baseProps} width={14} height={14} className={className}>
      <path d="M9.5 2.5h4v4" />
      <path d="M13.5 2.5 7.6 8.4" />
      <path d="M12 8.8v3.3a1.4 1.4 0 0 1-1.4 1.4H3.9a1.4 1.4 0 0 1-1.4-1.4V5.4A1.4 1.4 0 0 1 3.9 4h3.3" />
    </svg>
  );
}

export function InfoIcon({ className }) {
  return (
    <svg {...baseProps} className={className}>
      <circle cx="8" cy="8" r="6.2" />
      <path d="M8 7.3v3.5" />
      <circle cx="8" cy="5.1" r="0.6" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function ShieldCheckIcon({ className }) {
  return (
    <svg {...baseProps} className={className}>
      <path d="M8 1.9 13.2 4v3.8c0 3.2-2.2 5.4-5.2 6.4-3-1-5.2-3.2-5.2-6.4V4L8 1.9Z" />
      <path d="M5.7 8.1 7.3 9.7 10.5 6.4" />
    </svg>
  );
}

export function LinkIcon({ className }) {
  return (
    <svg {...baseProps} width={13} height={13} className={className}>
      <path d="M6.6 9.4 9.4 6.6" />
      <path d="M5.3 7.2 3.8 8.7a2.1 2.1 0 1 0 3 3l1.5-1.5" />
      <path d="M10.7 8.8l1.5-1.5a2.1 2.1 0 1 0-3-3L7.7 5.8" />
    </svg>
  );
}
