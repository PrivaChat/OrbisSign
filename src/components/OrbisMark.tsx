import React, { useId, useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const OrbisMark: React.FC<{ size?: number; className?: string }> = ({
  size = 36,
  className = '',
}) => {
  const uid = useId().replace(/:/g, '');
  const bgId = `orbisMarkBg-${uid}`;
  const ringId = `orbisMarkRing-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <defs>
        <linearGradient id={bgId} x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1B1922" />
          <stop offset="100%" stopColor="#09090D" />
        </linearGradient>
        <linearGradient id={ringId} x1="10" y1="10" x2="54" y2="54" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FF8738" />
          <stop offset="100%" stopColor="#A66AFF" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill={`url(#${bgId})`} />
      <circle
        cx="32"
        cy="32"
        r="21"
        stroke={`url(#${ringId})`}
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeDasharray="98 24"
      />
      <path
        d="M32 19L42 23.5V31.5C42 38 37.8 43.5 32 45.4C26.2 43.5 22 38 22 31.5V23.5L32 19Z"
        fill="#14131A"
        stroke={`url(#${ringId})`}
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path
        d="M28 32L31 35L36.5 29"
        stroke="#FFFFFF"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
};

export const IOSSwitch: React.FC<{
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  id?: string;
}> = ({ checked, onChange, label, id }) => (
  <button
    id={id}
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    onClick={() => onChange(!checked)}
    className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full p-0.5 transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF8738] cursor-pointer ${
      checked ? 'orbis-gradient' : 'bg-[#2A2734]'
    }`}
  >
    <span
      className={`pointer-events-none inline-block h-6 w-6 rounded-full bg-white shadow-md transition-transform duration-200 ${
        checked ? 'translate-x-5' : 'translate-x-0'
      }`}
    />
  </button>
);

export const PWAInstallButton: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={`inline-flex items-center justify-center gap-2 rounded-xl orbis-gradient text-white font-semibold transition-transform active:scale-[0.97] whitespace-nowrap shrink-0 cursor-pointer ${
          compact ? 'h-10 px-3 text-xs' : 'w-full h-11 px-4 text-sm'
        }`}
      >
        <Download className="w-4 h-4" />
        <span>Install App</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={`inline-flex items-center justify-center gap-2 rounded-xl liquid-glass-control text-white font-medium whitespace-nowrap shrink-0 cursor-pointer ${
            compact ? 'h-10 px-3 text-xs' : 'w-full h-11 px-4 text-sm'
          }`}
        >
          <Share className="w-4 h-4 text-[#FF8738]" />
          <span>Add to Home Screen</span>
        </button>

        {showIOSGuide && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="ios-install-title"
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-4"
          >
            <div className="w-full max-w-sm rounded-3xl liquid-glass-modal p-6">
              <div className="flex items-center justify-between mb-4">
                <h3 id="ios-install-title" className="text-lg font-semibold text-white">
                  Install ORBIS SIGN on iOS
                </h3>
                <button
                  type="button"
                  aria-label="Close installation guide"
                  onClick={() => setShowIOSGuide(false)}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full liquid-glass-control text-[#A5A1AD] hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <ol className="space-y-3 text-sm text-[#A5A1AD]">
                <li className="flex items-start gap-3">
                  <span className="w-6 h-6 rounded-full orbis-gradient text-white text-xs font-semibold flex items-center justify-center shrink-0">
                    1
                  </span>
                  <span>
                    Tap the <strong className="text-white">Share</strong> button in Safari&apos;s toolbar.
                  </span>
                </li>
                <li className="flex items-start gap-3">
                  <span className="w-6 h-6 rounded-full orbis-gradient text-white text-xs font-semibold flex items-center justify-center shrink-0">
                    2
                  </span>
                  <span>
                    Scroll down and select <strong className="text-white">Add to Home Screen</strong>.
                  </span>
                </li>
                <li className="flex items-start gap-3">
                  <span className="w-6 h-6 rounded-full orbis-gradient text-white text-xs font-semibold flex items-center justify-center shrink-0">
                    3
                  </span>
                  <span>
                    Launch ORBIS SIGN from your home screen for standalone native mode.
                  </span>
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-6 w-full h-11 rounded-2xl orbis-gradient text-white text-sm font-semibold cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
