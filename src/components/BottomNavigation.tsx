import React from 'react';
import { motion } from 'motion/react';
import {
  Award,
  Clock,
  FileSignature,
  LayoutDashboard,
  Settings as SettingsIcon,
} from 'lucide-react';
import type { AppTab } from '../types/orbis';
import type { TranslationBundle } from '../i18n/translations';

interface BottomNavigationProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  labels: TranslationBundle['nav'];
}

export const BottomNavigation: React.FC<BottomNavigationProps> = ({
  activeTab,
  onSelectTab,
  labels,
}) => {
  const items: Array<{ id: AppTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'dashboard', label: labels.dashboard, icon: LayoutDashboard },
    { id: 'certificates', label: labels.certificates, icon: Award },
    { id: 'signing', label: labels.signing, icon: FileSignature },
    { id: 'history', label: labels.history, icon: Clock },
    { id: 'settings', label: labels.settings, icon: SettingsIcon },
  ];

  return (
    <div
      className="lg:hidden fixed bottom-0 left-0 right-0 z-40 pointer-events-none px-3.5 pb-safe"
      style={{ paddingBottom: 'max(12px, env(safe-area-inset-bottom, 12px))' }}
    >
      <nav
        aria-label="Mobile Tab Navigation"
        className="pointer-events-auto max-w-md mx-auto rounded-full liquid-glass-dock p-1.5"
      >
        <div className="grid grid-cols-5 items-center gap-1">
          {items.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className="relative min-h-[48px] rounded-full flex flex-col items-center justify-center gap-0.5 px-1 transition-transform active:scale-95 cursor-pointer"
              >
                {isActive && (
                  <motion.span
                    layoutId="orbis-mobile-tab-capsule"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className="absolute inset-0 rounded-full liquid-glass-pill-active pointer-events-none"
                  />
                )}
                <Icon
                  className={`relative z-10 w-[20px] h-[20px] transition-colors ${
                    isActive ? 'text-[#FF8738]' : 'text-[#A5A1AD]'
                  }`}
                />
                <span
                  className={`relative z-10 text-[10px] font-medium tracking-tight truncate max-w-[62px] ${
                    isActive ? 'text-white' : 'text-[#A5A1AD]'
                  }`}
                >
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
};
