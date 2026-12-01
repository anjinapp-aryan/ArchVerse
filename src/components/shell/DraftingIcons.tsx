import React from "react";

interface IconProps {
  className?: string;
}

export function PlayIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <polygon points="4.5,3 13,8 4.5,13" />
    </svg>
  );
}

export function PauseIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      className={className}
      aria-hidden="true"
    >
      <rect x="4" y="3" width="2.5" height="10" rx="0.5" />
      <rect x="9.5" y="3" width="2.5" height="10" rx="0.5" />
    </svg>
  );
}

export function StepBackIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <line x1="3.5" y1="3.5" x2="3.5" y2="12.5" />
      <polygon points="12.5,3.5 6,8 12.5,12.5" />
    </svg>
  );
}

export function StepForwardIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <line x1="12.5" y1="3.5" x2="12.5" y2="12.5" />
      <polygon points="3.5,3.5 10,8 3.5,12.5" />
    </svg>
  );
}

export function ResetIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M3.5 7.5a4.75 4.75 0 1 1 1.25 3.25" />
      <polyline points="2.5,4.5 3.5,7.5 6.5,6.5" />
    </svg>
  );
}

export function LayersIcon({ className = "h-3.5 w-3.5" }: IconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <polygon points="8,2 14,5.2 8,8.4 2,5.2" />
      <polyline points="2,8.2 8,11.4 14,8.2" />
      <polyline points="2,11.2 8,14.4 14,11.2" />
    </svg>
  );
}

export function XRayIcon({ className = "h-3.5 w-3.5" }: IconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      className={className}
      aria-hidden="true"
    >
      <rect x="2.5" y="2.5" width="11" height="11" rx="1" />
      <rect
        x="5.5"
        y="5.5"
        width="5"
        height="5"
        strokeDasharray="1.5 1.5"
      />
    </svg>
  );
}

export function GridIcon({ className = "h-3.5 w-3.5" }: IconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      className={className}
      aria-hidden="true"
    >
      <rect x="2.5" y="2.5" width="11" height="11" />
      <line x1="6.2" y1="2.5" x2="6.2" y2="13.5" />
      <line x1="9.8" y1="2.5" x2="9.8" y2="13.5" />
      <line x1="2.5" y1="6.2" x2="13.5" y2="6.2" />
      <line x1="2.5" y1="9.8" x2="13.5" y2="9.8" />
    </svg>
  );
}

export function TagIcon({ className = "h-3.5 w-3.5" }: IconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      className={className}
      aria-hidden="true"
    >
      <circle cx="8" cy="6.5" r="3.5" />
      <line x1="8" y1="10" x2="8" y2="14" />
    </svg>
  );
}

export function SidebarIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      className={className}
      aria-hidden="true"
    >
      <rect x="2" y="2.5" width="12" height="11" rx="1" />
      <line x1="10.2" y1="2.5" x2="10.2" y2="13.5" />
    </svg>
  );
}
