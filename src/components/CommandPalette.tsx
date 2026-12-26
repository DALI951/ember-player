import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  Play,
  Bookmark,
  Film,
  Tv,
  Plus,
  Settings,
  BarChart3,
  Palette,
  PlayCircle,
  Maximize,
  ArrowRight,
} from 'lucide-react';
import { Episode, Series, ThemePreset } from '../types';
import { formatTime, THEME_PRESETS } from '../utils/format';

interface CommandItem {
  id: string;
  group: 'Series' | 'Episodes' | 'Moments' | 'Actions' | 'Themes';
  title: string;
  subtitle?: string;
  badge?: string;
  icon: React.ReactNode;
  run: () => void;
}

interface CommandPaletteProps {
  seriesList: Series[];
  onClose: () => void;
  onSelectSeries: (series: Series) => void;
  onPlayEpisode: (series: Series, episode: Episode, startAt?: number) => void;
  onOpenAddModal: () => void;
  onQuickPlayFile: () => void;
  onOpenSettings: () => void;
  onOpenStats: () => void;
  onChangeTheme: (theme: ThemePreset) => void;
  onToggleFullscreen: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  seriesList,
  onClose,
  onSelectSeries,
  onPlayEpisode,
  onOpenAddModal,
  onQuickPlayFile,
  onOpenSettings,
  onOpenStats,
  onChangeTheme,
  onToggleFullscreen,
}) => {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const items = useMemo<CommandItem[]>(() => {
    const q = query.trim().toLowerCase();
    const list: CommandItem[] = [];

    // 1) Series matches
    for (const s of seriesList) {
      const hay = `${s.title} ${(s.tags || []).join(' ')} ${s.type}`.toLowerCase();
      if (!q || hay.includes(q)) {
        list.push({
          id: `series-${s.id}`,
          group: 'Series',
          title: s.title,
          subtitle: `${s.episodes.length} episodes • ${s.type}`,
          badge: s.favorite ? 'Favorite' : undefined,
          icon:
            s.type === 'anime' ? (
              <Tv className="w-4 h-4 text-ember-400" />
            ) : (
              <Film className="w-4 h-4 text-ember-400" />
            ),
          run: () => {
            onSelectSeries(s);
            onClose();
          },
        });
      }
    }

    // 2) Bookmarked moments
    for (const s of seriesList) {
      for (const ep of s.episodes) {
        for (const bm of ep.bookmarks || []) {
          const hay = `${bm.label} ${s.title} ${ep.title}`.toLowerCase();
          if (!q || hay.includes(q)) {
            list.push({
              id: `bm-${bm.id}`,
              group: 'Moments',
              title: bm.label,
              subtitle: `${s.title} • Ep ${ep.episodeNumber} at ${formatTime(bm.time)}`,
              badge: formatTime(bm.time),
              icon: <Bookmark className="w-4 h-4 text-amber-400" />,
              run: () => {
                onPlayEpisode(s, ep, bm.time);
                onClose();
              },
            });
          }
        }
      }
    }

    // 3) Episode matches (show when searching, capped at 12 for speed)
    if (q.length >= 2) {
      let epCount = 0;
      for (const s of seriesList) {
        for (const ep of s.episodes) {
          if (epCount >= 12) break;
          const hay = `${s.title} ${ep.title} ep ${ep.episodeNumber} ${ep.season || ''}`.toLowerCase();
          if (hay.includes(q)) {
            epCount++;
            list.push({
              id: `ep-${ep.id}`,
              group: 'Episodes',
              title: `${ep.season ? `${ep.season} • ` : ''}Ep ${ep.episodeNumber}: ${ep.title}`,
              subtitle: s.title,
              badge: ep.duration > 0 ? formatTime(ep.duration) : undefined,
              icon: <Play className="w-3.5 h-3.5 text-ember-400 fill-ember-400/40" />,
              run: () => {
                onPlayEpisode(s, ep);
                onClose();
              },
            });
          }
        }
      }
    }

    // 4) Quick Actions
    const actions: CommandItem[] = [
      {
        id: 'act-add',
        group: 'Actions',
        title: 'Add Anime or Series Folder',
        subtitle: 'Import videos & seasons into your library',
        icon: <Plus className="w-4 h-4 text-ember-400" />,
        run: () => {
          onClose();
          onOpenAddModal();
        },
      },
      {
        id: 'act-quickplay',
        group: 'Actions',
        title: 'Quick Play Standalone Video File',
        subtitle: 'Open and play any video immediately',
        icon: <PlayCircle className="w-4 h-4 text-ember-400" />,
        run: () => {
          onClose();
          onQuickPlayFile();
        },
      },
      {
        id: 'act-stats',
        group: 'Actions',
        title: 'Open Watch Statistics & Activity',
        subtitle: 'View watch time, streaks, and codecs',
        icon: <BarChart3 className="w-4 h-4 text-ember-400" />,
        run: () => {
          onOpenStats();
          onClose();
        },
      },
      {
        id: 'act-settings',
        group: 'Actions',
        title: 'Open Player Settings',
        subtitle: 'Themes, subtitles, shortcuts, backups & updates',
        icon: <Settings className="w-4 h-4 text-zinc-300" />,
        run: () => {
          onClose();
          onOpenSettings();
        },
      },
      {
        id: 'act-fs',
        group: 'Actions',
        title: 'Toggle Fullscreen',
        subtitle: 'Switch immersive cinema fullscreen',
        badge: 'F',
        icon: <Maximize className="w-4 h-4 text-zinc-300" />,
        run: () => {
          onToggleFullscreen();
          onClose();
        },
      },
    ];

    for (const act of actions) {
      if (!q || `${act.title} ${act.subtitle}`.toLowerCase().includes(q)) {
        list.push(act);
      }
    }

    // 5) Themes
    for (const t of THEME_PRESETS) {
      if (!q || `theme ${t.name} ${t.desc}`.toLowerCase().includes(q)) {
        list.push({
          id: `theme-${t.id}`,
          group: 'Themes',
          title: `Switch Theme: ${t.name}`,
          subtitle: t.desc,
          icon: <Palette className="w-4 h-4" style={{ color: t.swatch }} />,
          run: () => {
            onChangeTheme(t.id);
            onClose();
          },
        });
      }
    }

    return list.slice(0, 30);
  }, [
    query,
    seriesList,
    onSelectSeries,
    onPlayEpisode,
    onOpenAddModal,
    onQuickPlayFile,
    onOpenSettings,
    onOpenStats,
    onChangeTheme,
    onToggleFullscreen,
    onClose,
  ]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((i) => (items.length > 0 ? (i + 1) % items.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((i) =>
          items.length > 0 ? (i - 1 + items.length) % items.length : 0
        );
      } else if (e.key === 'Enter' && items[activeIndex]) {
        e.preventDefault();
        items[activeIndex].run();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [items, activeIndex, onClose]);

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[70] bg-black/70 backdrop-blur-md flex items-start justify-center pt-[12vh] px-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="cinema-glass-strong animate-modal-in w-full max-w-xl rounded-2xl overflow-hidden"
      >
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-white/[0.08]">
          <Search className="w-4 h-4 text-ember-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to anime, episode, bookmarked moment, theme, or action..."
            className="flex-1 bg-transparent text-sm text-white placeholder-zinc-500 focus:outline-none"
          />
          <kbd className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-400 border border-white/[0.08]">
            ESC
          </kbd>
        </div>

        <div className="max-h-[55vh] overflow-y-auto py-2">
          {items.length === 0 ? (
            <div className="py-12 text-center text-xs text-zinc-500">
              No results matching "{query}"
            </div>
          ) : (
            items.map((item, idx) => {
              const prevGroup = idx > 0 ? items[idx - 1].group : null;
              const showGroup = item.group !== prevGroup;
              const selected = idx === activeIndex;
              return (
                <React.Fragment key={item.id}>
                  {showGroup && (
                    <div className="px-4 pt-2.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-zinc-500">
                      {item.group}
                    </div>
                  )}
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={item.run}
                    className={`w-full px-4 py-2.5 flex items-center justify-between gap-3 text-left transition-colors ${
                      selected
                        ? 'bg-ember-500/15 text-white'
                        : 'text-zinc-300 hover:bg-white/[0.04]'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${
                          selected
                            ? 'bg-ember-500/20 border-ember-500/40'
                            : 'bg-surface-850 border-white/[0.06]'
                        }`}
                      >
                        {item.icon}
                      </div>
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium truncate">{item.title}</div>
                        {item.subtitle && (
                          <div className="text-[11px] text-zinc-500 truncate">
                            {item.subtitle}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {item.badge && (
                        <span className="font-mono tabular-nums text-[10.5px] px-2 py-0.5 rounded-md bg-white/[0.06] text-zinc-300">
                          {item.badge}
                        </span>
                      )}
                      {selected && <ArrowRight className="w-3.5 h-3.5 text-ember-400" />}
                    </div>
                  </button>
                </React.Fragment>
              );
            })
          )}
        </div>

        <div className="px-4 py-2 border-t border-white/[0.06] bg-surface-950/60 flex items-center justify-between text-[10.5px] text-zinc-500">
          <div className="flex items-center gap-3">
            <span>
              <kbd className="font-mono text-zinc-300">↑↓</kbd> Navigate
            </span>
            <span>
              <kbd className="font-mono text-zinc-300">↵</kbd> Open / Play
            </span>
          </div>
          <span>Ember Command</span>
        </div>
      </div>
    </div>
  );
};
