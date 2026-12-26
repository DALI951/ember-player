import React from 'react';
import {
  Compass,
  Library,
  Heart,
  Bookmark,
  BarChart3,
  Plus,
  PlayCircle,
  PanelLeftClose,
  PanelLeftOpen,
  Palette,
} from 'lucide-react';
import { ThemePreset } from '../types';
import { THEME_PRESETS } from '../utils/format';

export type NavSection = 'home' | 'library' | 'favorites' | 'bookmarks' | 'stats';

interface SidebarProps {
  activeSection: NavSection;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onSelectSection: (section: NavSection) => void;
  onOpenAddModal: () => void;
  onQuickPlayFile: () => void;
  theme: ThemePreset;
  onChangeTheme: (theme: ThemePreset) => void;
  counts: {
    totalSeries: number;
    favorites: number;
    bookmarks: number;
  };
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeSection,
  collapsed,
  onToggleCollapse,
  onSelectSection,
  onOpenAddModal,
  onQuickPlayFile,
  theme,
  onChangeTheme,
  counts,
}) => {
  const navItems: Array<{
    id: NavSection;
    label: string;
    icon: React.FC<{ className?: string }>;
    badge?: number;
  }> = [
    { id: 'home', label: 'Cinema Hub', icon: Compass },
    { id: 'library', label: 'All Library', icon: Library, badge: counts.totalSeries },
    { id: 'favorites', label: 'Favorites', icon: Heart, badge: counts.favorites },
    { id: 'bookmarks', label: 'Moments', icon: Bookmark, badge: counts.bookmarks },
    { id: 'stats', label: 'Watch Stats', icon: BarChart3 },
  ];

  return (
    <aside
      className={`shrink-0 h-full bg-surface-900/75 border-r border-white/[0.06] flex flex-col justify-between transition-[width] duration-200 ease-expo select-none ${
        collapsed ? 'w-[66px]' : 'w-[228px]'
      }`}
    >
      {/* Top navigation */}
      <div className="p-2.5 space-y-4">
        <div className="space-y-1">
          {!collapsed && (
            <div className="px-2.5 pt-1 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-zinc-500">
              Explore
            </div>
          )}
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectSection(item.id)}
                title={collapsed ? item.label : undefined}
                className={`tactile w-full flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-[13px] font-medium relative ${
                  collapsed ? 'justify-center' : 'justify-between'
                } ${
                  active
                    ? 'bg-ember-500/15 text-ember-200 border border-ember-500/30 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                    : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.05] border border-transparent'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      active ? 'text-ember-400' : 'text-zinc-500'
                    }`}
                  />
                  {!collapsed && <span className="truncate">{item.label}</span>}
                </span>
                {!collapsed && typeof item.badge === 'number' && item.badge > 0 && (
                  <span
                    className={`font-mono tabular-nums text-[10.5px] px-1.5 py-0.5 rounded-md ${
                      active
                        ? 'bg-ember-500/25 text-ember-200'
                        : 'bg-white/[0.05] text-zinc-500'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Actions */}
        <div className="pt-2 border-t border-white/[0.06] space-y-1.5">
          {!collapsed && (
            <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-zinc-500">
              Actions
            </div>
          )}
          <button
            type="button"
            onClick={onOpenAddModal}
            title={collapsed ? 'Add Anime / Series' : undefined}
            className={`cinema-btn-primary w-full flex items-center gap-2 rounded-xl py-2 text-[12.5px] font-semibold text-white ${
              collapsed ? 'justify-center px-0' : 'px-3'
            }`}
          >
            <Plus className="w-4 h-4 shrink-0" />
            {!collapsed && <span className="truncate">Add Anime / Series</span>}
          </button>

          <button
            type="button"
            onClick={onQuickPlayFile}
            title={collapsed ? 'Quick Play Video File' : undefined}
            className={`tactile w-full flex items-center gap-2 rounded-xl py-2 text-[12.5px] font-medium text-zinc-300 hover:text-white bg-surface-850/80 hover:bg-surface-800 border border-white/[0.07] ${
              collapsed ? 'justify-center px-0' : 'px-3'
            }`}
          >
            <PlayCircle className="w-4 h-4 text-ember-400 shrink-0" />
            {!collapsed && <span className="truncate">Quick Play File</span>}
          </button>
        </div>
      </div>

      {/* Bottom: Quick Theme Switcher & Collapse */}
      <div className="p-2.5 border-t border-white/[0.06] space-y-2.5">
        {!collapsed ? (
          <div className="px-2 py-2 rounded-xl bg-surface-950/60 border border-white/[0.05]">
            <div className="flex items-center justify-between mb-2">
              <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-zinc-500">
                <Palette className="w-3 h-3 text-ember-400" />
                Atmosphere
              </span>
              <span className="text-[10px] text-zinc-400 capitalize">{theme}</span>
            </div>
            <div className="flex items-center justify-between gap-1.5">
              {THEME_PRESETS.map((t) => {
                const active = theme === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => onChangeTheme(t.id)}
                    title={`${t.name} — ${t.desc}`}
                    className={`tactile relative w-7 h-7 rounded-lg flex items-center justify-center border ${
                      active
                        ? 'border-white/70 scale-105 shadow-md'
                        : 'border-white/10 hover:border-white/30'
                    }`}
                    style={{ backgroundColor: t.bg }}
                  >
                    <span
                      className="w-3 h-3 rounded-full"
                      style={{
                        backgroundColor: t.swatch,
                        boxShadow: active ? `0 0 10px ${t.swatch}` : undefined,
                      }}
                    />
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        <button
          type="button"
          onClick={onToggleCollapse}
          className={`tactile w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.05] ${
            collapsed ? 'justify-center' : 'justify-between'
          }`}
          title={collapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
        >
          {!collapsed && <span>Collapse Rail</span>}
          {collapsed ? (
            <PanelLeftOpen className="w-4 h-4" />
          ) : (
            <PanelLeftClose className="w-4 h-4" />
          )}
        </button>
      </div>
    </aside>
  );
};
