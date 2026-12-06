import React from 'react';
import {
  Award,
  Clock,
  FileSignature,
  LayoutDashboard,
  Plus,
  Settings as SettingsIcon,
} from 'lucide-react';
import type { AppTab, UserProfile } from '../types/orbis';
import type { TranslationBundle } from '../i18n/translations';
import { OrbisMark, PWAInstallButton } from './OrbisMark';

interface SidebarProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  onOpenImporter: () => void;
  user: UserProfile | null;
  labels: TranslationBundle['nav'];
  certCount: number;
  isPreviewMode: boolean;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onSelectTab,
  onOpenImporter,
  user,
  labels,
  certCount,
  isPreviewMode,
}) => {
  const navItems: Array<{ id: AppTab; label: string; icon: React.ComponentType<{ className?: string }>; count?: number }> = [
    { id: 'dashboard', label: labels.dashboard, icon: LayoutDashboard },
    { id: 'certificates', label: labels.certificates, icon: Award, count: certCount },
    { id: 'signing', label: labels.signing, icon: FileSignature },
    { id: 'history', label: labels.history, icon: Clock },
    { id: 'settings', label: labels.settings, icon: SettingsIcon },
  ];

  return (
    <aside
      aria-label="Primary Navigation"
      className="hidden lg:flex lg:flex-col lg:w-[264px] lg:shrink-0 liquid-glass-sidebar min-h-screen sticky top-0 h-screen px-4 py-6 justify-between"
    >
      <div className="space-y-6">
        {/* Brand */}
        <div className="flex items-center gap-3 px-2">
          <OrbisMark size={38} />
          <div className="min-w-0">
            <span className="block text-base font-semibold tracking-tight text-white whitespace-nowrap">
              ORBIS SIGN
            </span>
          </div>
        </div>

        {/* Primary CTA */}
        <button
          type="button"
          onClick={onOpenImporter}
          className="w-full h-11 rounded-2xl orbis-gradient text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-transform active:scale-[0.98] whitespace-nowrap cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Import Certificate</span>
        </button>

        {/* Navigation Links */}
        <nav className="space-y-1.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`w-full min-h-[44px] px-3.5 rounded-2xl flex items-center justify-between text-sm font-medium transition-all whitespace-nowrap cursor-pointer ${
                  isActive
                    ? 'liquid-glass-pill-active text-white'
                    : 'text-[#A5A1AD] hover:text-white hover:bg-white/[0.04]'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon
                    className={`w-[18px] h-[18px] shrink-0 ${
                      isActive ? 'text-[#FF8738]' : 'text-[#A5A1AD]'
                    }`}
                  />
                  <span>{item.label}</span>
                </span>
                {typeof item.count === 'number' && item.count > 0 && (
                  <span className="text-xs font-mono-tabular text-[#A5A1AD]">
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom User & PWA Install */}
      <div className="space-y-3 pt-4">
        <PWAInstallButton />

        <button
          type="button"
          onClick={() => onSelectTab('settings')}
          className="w-full p-3 rounded-2xl liquid-glass-card liquid-glass-interactive flex items-center gap-3 text-left cursor-pointer"
        >
          {user?.photoURL ? (
            <img
              src={user.photoURL}
              alt={user.displayName}
              referrerPolicy="no-referrer"
              className="w-9 h-9 rounded-full object-cover shrink-0"
            />
          ) : (
            <div className="w-9 h-9 rounded-full orbis-gradient flex items-center justify-center text-xs font-semibold text-white shrink-0">
              {(user?.displayName?.[0] || 'O').toUpperCase()}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-white truncate">
              {isPreviewMode ? 'Preview Guest' : user?.displayName || 'Google User'}
            </p>
            <p className="text-xs text-[#A5A1AD] truncate">
              {isPreviewMode ? 'Sign in for cloud sync' : user?.email || ''}
            </p>
          </div>
        </button>
      </div>
    </aside>
  );
};
