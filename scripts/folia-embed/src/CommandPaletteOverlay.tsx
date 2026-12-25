import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlignJustify,
  Check,
  CircleHelp,
  Command,
  CornerDownLeft,
  Disc,
  LayoutGrid,
  ListMusic,
  Moon,
  Palette,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  Sliders,
  Sparkles,
  Subtitles,
  Sun,
  Timer,
  Volume2,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Theme, VisualizerBackgroundMode, VisualizerMode } from '../types';
import { VISUALIZER_REGISTRY, getVisualizerModeLabel } from '../components/visualizer/registry';
import { VISUALIZER_BACKGROUND_REGISTRY, getVisualizerBackgroundModeLabel } from '../components/visualizer/backgrounds/registry';
import CommandPaletteCapsuleFrame from '../components/command-palette/CommandPaletteCapsuleFrame';
import CommandPaletteVolumeControl from '../components/command-palette/CommandPaletteVolumeControl';
import SubtitleSettingsSurfaceView from '../components/command-palette/surfaces/SubtitleSettingsSurfaceView';
import SleepTimerSurfaceView from '../components/command-palette/surfaces/SleepTimerSurfaceView';
import { selectSleepTimerSnapshot, useSleepTimerStore } from '../stores/useSleepTimerStore';
import { useShallow } from 'zustand/react/shallow';
import {
  CAPSULE_HANDBACK_DELAY_MS,
  capsuleBodyHeight,
  installOpenPointerTracker,
  listArrowStep,
  readCapsuleFrame,
  type CapsuleFrame,
} from '../components/command-palette/capsuleFrame';
import { useCapsulePaletteStore } from '../stores/useCapsulePaletteStore';

export type PaletteMode = 'all' | 'visualizer' | 'queue' | 'subtitles' | 'volume' | 'sleep-timer';

export interface PaletteTrackItem {
  id: string;
  title: string;
  artist: string;
}

export interface PaletteStemItem {
  id: string;
  label: string;
}

interface CommandItem {
  id: string;
  group: string;
  title: string;
  alias?: string;
  subtitle?: string;
  icon: React.ReactNode;
  keepOpenOnRun?: boolean;
  run: () => void;
}

interface CommandPaletteOverlayProps {
  isOpen: boolean;
  onClose: () => void;
  mode?: PaletteMode;
  onSelectMode?: (mode: PaletteMode) => void;
  onClearMode?: () => void;
  isDaylight: boolean;
  theme: Theme;
  playlist: PaletteTrackItem[];
  currentTrackId: string;
  stems: PaletteStemItem[];
  activeStem: string;
  visualizerMode: VisualizerMode;
  backgroundMode: VisualizerBackgroundMode;
  pauseAfterTrack: boolean;
  volume: number;
  isMuted: boolean;
  randomVisualizerModePerSong: boolean;
  onSelectTrack: (id: string) => void;
  onSelectStem: (id: string) => void;
  onSelectVisualizer: (mode: VisualizerMode) => void;
  onSelectBackground: (mode: VisualizerBackgroundMode) => void;
  onVolumeChange: (v: number) => void;
  onVolumePreview: (v: number) => void;
  onToggleMute: () => void;
  onToggleRandomVisualizer: () => void;
  onOpenLyricsTimeline: () => void;
  onOpenVisPlayground: () => void;
  onOpenThemePark: () => void;
  onGenerateAITheme?: () => void;
  onOpenAiThemeSettings?: () => void;
  onOpenEqualizer: () => void;
  onOpenLyricMatch: () => void;
  onAutoMatchLyrics: () => void;
  onOpenLyricFile: () => void;
  onOpenLyricFilter: () => void;
  onTogglePanel: () => void;
  onToggleDaylight: () => void;
  onNudgeLyricOffset: (deltaMs: number | null) => void;
  onTogglePauseAfterTrack: (enabled: boolean) => void;
  onBackToStudio: () => void;
  onPrevTrack?: () => void;
  onNextTrack?: () => void;
  onOpenPlaylist?: () => void;
  onOpenVisualizerPicker?: () => void;
}

export const CommandPaletteOverlay: React.FC<CommandPaletteOverlayProps> = ({
  isOpen,
  onClose,
  mode = 'all',
  onSelectMode,
  onClearMode,
  isDaylight,
  theme,
  playlist,
  currentTrackId,
  stems,
  activeStem,
  visualizerMode,
  backgroundMode,
  pauseAfterTrack,
  volume,
  isMuted,
  randomVisualizerModePerSong,
  onSelectTrack,
  onSelectStem,
  onSelectVisualizer,
  onSelectBackground,
  onVolumeChange,
  onVolumePreview,
  onToggleMute,
  onToggleRandomVisualizer,
  onOpenLyricsTimeline,
  onOpenVisPlayground,
  onOpenThemePark,
  onGenerateAITheme,
  onOpenAiThemeSettings,
  onOpenEqualizer,
  onOpenLyricMatch,
  onAutoMatchLyrics,
  onOpenLyricFile,
  onOpenLyricFilter,
  onTogglePanel,
  onToggleDaylight,
  onNudgeLyricOffset,
  onTogglePauseAfterTrack,
  onBackToStudio,
  onPrevTrack,
  onNextTrack,
  onOpenPlaylist,
  onOpenVisualizerPicker,
}) => {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const [keepOpen, setKeepOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [sleepQueryFeedback, setSleepQueryFeedback] = useState<{ isError: boolean; text: string } | null>(null);
  const sleepState = useSleepTimerStore(useShallow(selectSleepTimerSnapshot));
  const inputRef = useRef<HTMLInputElement>(null);
  const activeRowRef = useRef<HTMLButtonElement>(null);

  useEffect(() => installOpenPointerTracker(), []);

  // Measure the bottom player capsule once on open and again on close so the panel morphs out of it.
  const wasOpenRef = useRef(false);
  const capsuleFrameRef = useRef<CapsuleFrame | null>(null);
  const capsuleExitFrameRef = useRef<CapsuleFrame | null>(null);
  if (isOpen && !wasOpenRef.current) {
    capsuleFrameRef.current = readCapsuleFrame(useCapsulePaletteStore.getState().anchor);
    capsuleExitFrameRef.current = null;
  } else if (!isOpen && wasOpenRef.current && capsuleFrameRef.current) {
    capsuleExitFrameRef.current = readCapsuleFrame(useCapsulePaletteStore.getState().anchor) ?? capsuleFrameRef.current;
  }
  wasOpenRef.current = isOpen;

  const capsuleFrame = capsuleFrameRef.current;
  const isCapsuleFrame = capsuleFrame !== null;

  useEffect(() => {
    const store = useCapsulePaletteStore.getState();
    if (isOpen && isCapsuleFrame) {
      store.setIsMorphed(true);
      return;
    }
    if (!store.isMorphed) {
      return;
    }
    if (isOpen) {
      store.setIsMorphed(false);
      return;
    }
    const timer = window.setTimeout(
      () => useCapsulePaletteStore.getState().setIsMorphed(false),
      CAPSULE_HANDBACK_DELAY_MS,
    );
    return () => window.clearTimeout(timer);
  }, [isCapsuleFrame, isOpen]);

  useEffect(() => () => useCapsulePaletteStore.getState().setIsMorphed(false), []);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setActiveIdx(0);
      setShowAll(false);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [isOpen, mode]);

  const commands = useMemo<CommandItem[]>(() => {
    const items: CommandItem[] = [
      {
        id: 'act-pick-visualizer',
        group: t('commandPalette.groupVisualizer', '可视化'),
        title: t('commandPalette.pickVisualizer', '选择可视化'),
        alias: 'pick a visualizer',
        subtitle: t('commandPalette.pickVisualizerDesc', '浏览歌词动画模式，点击即可切换'),
        icon: <LayoutGrid size={16} />,
        keepOpenOnRun: true,
        run: () => onOpenVisualizerPicker?.(),
      },
      {
        id: 'act-vis-playground',
        group: t('commandPalette.groupSettings', '设置'),
        title: t('visPlayground.title', '字幕与排版工坊'),
        alias: 'playground',
        subtitle: t('visPlayground.subtitle', '19 种歌词样式、字体、大小、动效微调'),
        icon: <Sparkles size={16} />,
        run: onOpenVisPlayground,
      },
      {
        id: 'act-subtitles',
        group: t('commandPalette.groupSettings', '设置'),
        title: t('commandPalette.subtitles', '字幕调节'),
        alias: 'subtitles',
        subtitle: '底部字幕的行数、透明度、背景与副字幕',
        icon: <Subtitles size={16} />,
        keepOpenOnRun: true,
        run: () => onSelectMode?.('subtitles'),
      },
      {
        id: 'act-volume',
        group: t('commandPalette.groupPlayback', '播放'),
        title: t('commandPalette.volume', '音量条'),
        alias: 'volume',
        subtitle: '调整播放音量或静音',
        icon: <Volume2 size={16} />,
        keepOpenOnRun: true,
        run: () => onSelectMode?.('volume'),
      },
      {
        id: 'act-queue',
        group: t('commandPalette.groupPlayback', '播放'),
        title: t('ui.queue', '队列'),
        alias: 'queue',
        subtitle: '在命令面板内搜索并切歌',
        icon: <ListMusic size={16} />,
        keepOpenOnRun: true,
        run: () => onSelectMode?.('queue'),
      },
      {
        id: 'act-lyrics-timeline',
        group: t('localMusic.lyricsMatchSearch', '歌词'),
        title: t('ui.lyricsTimeline', '全文歌词时间轴'),
        alias: 'timeline',
        subtitle: '浏览整首歌词并点击任意一句跳转 (L)',
        icon: <AlignJustify size={16} />,
        run: onOpenLyricsTimeline,
      },
      {
        id: 'act-random-visualizer',
        group: t('commandPalette.groupVisualizer', '可视化'),
        title: '切歌随机切换歌词样式',
        alias: 'random visualizer',
        subtitle: randomVisualizerModePerSong ? '已开启 · 每次切歌自动随机切换样式' : '已关闭 · 切歌保持当前样式',
        icon: <Shuffle size={16} />,
        run: onToggleRandomVisualizer,
      },
      {
        id: 'act-lyric-match',
        group: t('localMusic.lyricsMatchSearch', '歌词'),
        title: t('localMusic.matchLyrics', '匹配歌词'),
        alias: 'match lyrics',
        subtitle: '网易云 / QQ 音乐 / 酷狗 / AMLL 逐字歌词',
        icon: <Search size={16} />,
        run: onOpenLyricMatch,
      },
      {
        id: 'act-next-track',
        group: t('commandPalette.groupPlayback', '播放'),
        title: t('options.playerControlSlotAction_next', '下一首'),
        alias: 'next track',
        subtitle: '播放下一首',
        icon: <SkipForward size={16} />,
        run: () => onNextTrack?.(),
      },
      {
        id: 'act-prev-track',
        group: t('commandPalette.groupPlayback', '播放'),
        title: t('options.playerControlSlotAction_prev', '上一首'),
        alias: 'prev track',
        subtitle: '播放上一首',
        icon: <SkipBack size={16} />,
        run: () => onPrevTrack?.(),
      },
      {
        id: 'act-theme-park',
        group: t('commandPalette.groupSettings', '设置'),
        title: t('themePark.title', '主题公园'),
        alias: 'theme park',
        subtitle: t('themePark.subtitle', '自定义夜间与日光双套配色主题'),
        icon: <Palette size={16} />,
        run: onOpenThemePark,
      },
      {
        id: 'act-ai-theme-generate',
        group: t('commandPalette.groupSettings', '设置'),
        title: '生成 AI 主题',
        alias: 'ai theme',
        subtitle: '调用文本大模型为当前歌曲生成亮暗双配色主题',
        icon: <Sparkles size={16} />,
        run: () => onGenerateAITheme?.(),
      },
      {
        id: 'act-ai-theme-settings',
        group: t('commandPalette.groupSettings', '设置'),
        title: 'AI 主题接口设置',
        alias: 'ai settings',
        subtitle: '配置大模型服务商、接口地址、模型与 API Key',
        icon: <Sliders size={16} />,
        run: () => onOpenAiThemeSettings?.(),
      },
      {
        id: 'act-equalizer',
        group: t('ui.audio', '音频'),
        title: t('ui.equalizerTitle', '音频效果器'),
        alias: 'equalizer',
        subtitle: '打开 10 段均衡器与音效',
        icon: <Sliders size={16} />,
        run: onOpenEqualizer,
      },
      {
        id: 'act-lyric-automatch',
        group: t('localMusic.lyricsMatchSearch', '歌词'),
        title: '自动匹配最佳逐字歌词',
        alias: 'auto match',
        icon: <Sparkles size={16} />,
        run: onAutoMatchLyrics,
      },
      {
        id: 'act-lyric-file',
        group: t('localMusic.lyricsMatchSearch', '歌词'),
        title: '导入 / 导出歌词文件',
        alias: 'lyric file',
        subtitle: '.lrc / .ttml / .fia',
        icon: <Disc size={16} />,
        run: onOpenLyricFile,
      },
      {
        id: 'act-lyric-filter',
        group: t('localMusic.lyricsMatchSearch', '歌词'),
        title: '歌词过滤与制作人员行设置',
        alias: 'lyric filter',
        icon: <Sliders size={16} />,
        run: onOpenLyricFilter,
      },
      {
        id: 'act-toggle-panel',
        group: t('commandPalette.groupPanel', '面板'),
        title: t('ui.togglePanel', '展开 / 收起右侧控制面板'),
        alias: 'panel',
        icon: <Command size={16} />,
        run: onTogglePanel,
      },
      {
        id: 'act-daylight',
        group: t('commandPalette.groupSettings', '设置'),
        title: isDaylight ? t('options.daylightModeDark', '切换到暗色模式') : t('options.daylightModeLight', '切换到日光模式'),
        alias: 'daylight',
        icon: isDaylight ? <Moon size={16} /> : <Sun size={16} />,
        run: onToggleDaylight,
      },
      {
        id: 'act-lyric-minus',
        group: t('localMusic.lyricTimelineOffset', '时间轴'),
        title: '歌词提前 250ms',
        alias: '-250ms',
        icon: <Timer size={16} />,
        run: () => onNudgeLyricOffset(-250),
      },
      {
        id: 'act-lyric-plus',
        group: t('localMusic.lyricTimelineOffset', '时间轴'),
        title: '歌词延后 250ms',
        alias: '+250ms',
        icon: <Timer size={16} />,
        run: () => onNudgeLyricOffset(250),
      },
      {
        id: 'act-lyric-reset',
        group: t('localMusic.lyricTimelineOffset', '时间轴'),
        title: '重置歌词时间偏移 (0ms)',
        alias: 'reset offset',
        icon: <Timer size={16} />,
        run: () => onNudgeLyricOffset(null),
      },
      {
        id: 'act-sleep-timer',
        group: t('commandPalette.groupSettings', '设置'),
        title: t('commandPalette.sleepTimerTitle', '睡眠定时'),
        alias: 'sleep timer',
        subtitle: pauseAfterTrack
          ? '已开启：播完当前曲自动暂停'
          : sleepState.sleepTimerEnabled && sleepState.sleepTimerDeadlineMs
            ? '倒计时运行中，点击查看或修改'
            : '15/30/45/60 分钟定时暂停或播完当前曲暂停',
        icon: <Timer size={16} />,
        keepOpenOnRun: true,
        run: () => onSelectMode?.('sleep-timer'),
      },
      {
        id: 'act-back-studio',
        group: t('commandPalette.groupNavigation', '导航'),
        title: t('ui.backToHome', '返回 YoYo RVC 工作台'),
        alias: 'home',
        icon: <X size={16} />,
        run: onBackToStudio,
      },
    ];

    stems.forEach((s) => {
      items.push({
        id: `stem-${s.id}`,
        group: 'RVC 分轨',
        title: `切换音轨：${s.label}`,
        alias: s.id,
        subtitle: activeStem === s.id ? '当前正在播放' : undefined,
        icon: <Disc size={16} />,
        run: () => onSelectStem(s.id),
      });
    });

    VISUALIZER_REGISTRY.forEach((entry) => {
      const label = getVisualizerModeLabel(entry.mode, t);
      const desc = t(
        `commandPalette.pickerDescription.visualizer.${entry.mode}`,
        t(`commandPalette.commands.visualizer-${entry.mode}.description`, label),
      );
      items.push({
        id: `vis-${entry.mode}`,
        group: t('commandPalette.groupVisualizer', '可视化'),
        title: label,
        alias: entry.mode,
        subtitle: visualizerMode === entry.mode ? `当前样式 · ${desc}` : desc,
        icon: <Sparkles size={16} />,
        run: () => onSelectVisualizer(entry.mode),
      });
    });

    VISUALIZER_BACKGROUND_REGISTRY.forEach((entry) => {
      if (entry.mode === 'url') return;
      items.push({
        id: `bg-${entry.mode}`,
        group: t('ui.visualizerBackground', '背景'),
        title: getVisualizerBackgroundModeLabel(entry.mode, t),
        alias: entry.mode,
        subtitle: backgroundMode === entry.mode ? '当前背景' : entry.mode,
        icon: <Palette size={16} />,
        run: () => onSelectBackground(entry.mode),
      });
    });

    playlist.forEach((track) => {
      items.push({
        id: `track-${track.id}`,
        group: t('ui.queue', '播放列表'),
        title: track.title,
        subtitle: track.id === currentTrackId ? `${track.artist || ''} · 正在播放` : track.artist,
        icon: <Disc size={16} />,
        run: () => onSelectTrack(track.id),
      });
    });

    return items;
  }, [
    t,
    isDaylight,
    stems,
    activeStem,
    visualizerMode,
    backgroundMode,
    playlist,
    currentTrackId,
    pauseAfterTrack,
    sleepState.sleepTimerEnabled,
    sleepState.sleepTimerDeadlineMs,
    randomVisualizerModePerSong,
    onSelectMode,
    onToggleRandomVisualizer,
    onOpenLyricsTimeline,
    onOpenVisualizerPicker,
    onOpenVisPlayground,
    onOpenThemePark,
    onGenerateAITheme,
    onOpenAiThemeSettings,
    onOpenEqualizer,
    onOpenLyricMatch,
    onAutoMatchLyrics,
    onOpenLyricFile,
    onOpenLyricFilter,
    onTogglePanel,
    onToggleDaylight,
    onNudgeLyricOffset,
    onTogglePauseAfterTrack,
    onBackToStudio,
    onPrevTrack,
    onNextTrack,
    onOpenPlaylist,
    onSelectStem,
    onSelectVisualizer,
    onSelectBackground,
    onSelectTrack,
  ]);

  const visualizerItems = useMemo(() => {
    return VISUALIZER_REGISTRY.map((entry) => {
      const label = getVisualizerModeLabel(entry.mode, t);
      const desc = t(
        `commandPalette.pickerDescription.visualizer.${entry.mode}`,
        t(`commandPalette.commands.visualizer-${entry.mode}.description`, label),
      );
      return {
        mode: entry.mode,
        title: label,
        description: desc,
      };
    });
  }, [t]);

  const filteredVisualizers = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return visualizerItems;
    return visualizerItems.filter(
      (v) =>
        v.title.toLowerCase().includes(q)
        || v.description.toLowerCase().includes(q)
        || v.mode.toLowerCase().includes(q),
    );
  }, [visualizerItems, query]);

  const filteredQueue = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return playlist;
    return playlist.filter(
      (item) => item.title.toLowerCase().includes(q) || (item.artist || '').toLowerCase().includes(q),
    );
  }, [playlist, query]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return showAll ? commands : commands.slice(0, 32);
    return commands.filter(
      (c) =>
        c.title.toLowerCase().includes(q)
        || (c.alias && c.alias.toLowerCase().includes(q))
        || (c.subtitle && c.subtitle.toLowerCase().includes(q))
        || c.group.toLowerCase().includes(q),
    ).slice(0, 40);
  }, [commands, query, showAll]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query, mode]);

  useEffect(() => {
    activeRowRef.current?.scrollIntoView({ block: 'nearest' });
  }, [activeIdx]);

  const isReversedList = isCapsuleFrame && mode === 'all' && filtered.length > 0;

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (showAll) {
          setShowAll(false);
          return;
        }
        onClose();
        return;
      }

      if (event.isComposing) return;

      if (event.key === 'Backspace' && mode !== 'all' && query === '') {
        event.preventDefault();
        onClearMode?.();
        return;
      }

      if (mode === 'visualizer') {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          const step = event.key === 'ArrowDown' ? 1 : -1;
          setActiveIdx((i) => Math.min(Math.max(0, filteredVisualizers.length - 1), Math.max(0, i + step)));
          return;
        }
        if (event.key === 'Enter' && filteredVisualizers[activeIdx]) {
          event.preventDefault();
          onSelectVisualizer(filteredVisualizers[activeIdx].mode);
          if (!keepOpen) onClose();
        }
        return;
      }

      if (mode === 'queue') {
        const step = listArrowStep(event.key, false);
        if (step !== 0) {
          event.preventDefault();
          setActiveIdx((i) => Math.min(Math.max(0, filteredQueue.length - 1), Math.max(0, i + step)));
          return;
        }
        if (event.key === 'Enter' && filteredQueue[activeIdx]) {
          event.preventDefault();
          onSelectTrack(filteredQueue[activeIdx].id);
          onClose();
        }
        return;
      }

      if (mode === 'volume') {
        if (event.key === 'Enter') {
          const parsed = Number(query.trim());
          if (query.trim() !== '' && Number.isFinite(parsed) && parsed >= 0 && parsed <= 100) {
            event.preventDefault();
            onVolumeChange(parsed / 100);
            onClose();
          }
        }
        return;
      }

      if (mode === 'subtitles') {
        return;
      }

      if (mode === 'sleep-timer') {
        if (event.key === 'Enter' && query.trim() !== '') {
          event.preventDefault();
          const mins = parseInt(query.trim(), 10);
          if (Number.isFinite(mins) && /^\d+$/.test(query.trim()) && mins > 0 && mins <= 999 * 60 + 59) {
            onTogglePauseAfterTrack(false);
            sleepState.handleSetSleepTimerHours(Math.floor(mins / 60));
            sleepState.handleSetSleepTimerMinutes(mins % 60);
            sleepState.handleToggleSleepTimer(true);
            setQuery('');
            setSleepQueryFeedback(null);
          } else {
            setSleepQueryFeedback({ isError: true, text: '请输入大于 0 的分钟数（如 15、30、45）' });
          }
        }
        return;
      }

      const arrowStep = listArrowStep(event.key, isReversedList);
      if (arrowStep !== 0) {
        event.preventDefault();
        setActiveIdx((i) => Math.min(Math.max(0, filtered.length - 1), Math.max(0, i + arrowStep)));
        return;
      }

      if (event.key === 'Enter' && filtered[activeIdx]) {
        event.preventDefault();
        const item = filtered[activeIdx];
        item.run();
        if (!item.keepOpenOnRun) onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    isOpen,
    showAll,
    mode,
    query,
    activeIdx,
    keepOpen,
    isReversedList,
    filtered,
    filteredVisualizers,
    filteredQueue,
    onClose,
    onClearMode,
    onSelectVisualizer,
    onSelectTrack,
    onVolumeChange,
  ]);

  const panelBg = isDaylight ? 'bg-white/70 text-zinc-950' : 'bg-zinc-950/70 text-white';
  const panelBorderColor = isDaylight ? 'rgba(0,0,0,0.10)' : 'rgba(255,255,255,0.12)';
  const itemActiveBg = isDaylight ? 'bg-black/10' : 'bg-white/10';
  const itemIdleBg = isDaylight ? 'hover:bg-black/5' : 'hover:bg-white/5';
  const overlayBackdrop = {
    backgroundColor: isDaylight ? 'rgba(250,250,249,0.46)' : 'rgba(0,0,0,0.48)',
  };

  const pinnedRow = (
    <div
      className={`${isCapsuleFrame ? 'mb-3' : 'mt-4'} grid grid-cols-3 gap-3 px-2 sm:px-5`}
      data-testid="command-palette-pinned-row"
    >
      <button
        type="button"
        onClick={() => {
          onPrevTrack?.();
          requestAnimationFrame(() => inputRef.current?.focus());
        }}
        className={`flex min-w-0 items-center justify-center gap-2 rounded-full border px-3 py-2 text-xs font-medium shadow-2xl transition-[filter] ${panelBg} ${
          isDaylight ? 'hover:brightness-95' : 'hover:brightness-125'
        }`}
        style={{ borderColor: panelBorderColor, color: 'var(--text-primary)' }}
      >
        <SkipBack size={14} />
        <span className="truncate">{t('options.playerControlSlotAction_prev', '上一首')}</span>
      </button>
      <button
        type="button"
        onClick={() => {
          onNextTrack?.();
          requestAnimationFrame(() => inputRef.current?.focus());
        }}
        className={`flex min-w-0 items-center justify-center gap-2 rounded-full border px-3 py-2 text-xs font-medium shadow-2xl transition-[filter] ${panelBg} ${
          isDaylight ? 'hover:brightness-95' : 'hover:brightness-125'
        }`}
        style={{ borderColor: panelBorderColor, color: 'var(--text-primary)' }}
      >
        <SkipForward size={14} />
        <span className="truncate">{t('options.playerControlSlotAction_next', '下一首')}</span>
      </button>
      <button
        type="button"
        onClick={() => {
          onOpenPlaylist?.();
          onClose();
        }}
        className={`flex min-w-0 items-center justify-center gap-2 rounded-full border px-3 py-2 text-xs font-medium shadow-2xl transition-[filter] ${panelBg} ${
          isDaylight ? 'hover:brightness-95' : 'hover:brightness-125'
        }`}
        style={{ borderColor: panelBorderColor, color: 'var(--text-primary)' }}
      >
        <ListMusic size={14} />
        <span className="truncate">面板: 队列</span>
      </button>
    </div>
  );

  const modeChipLabel =
    mode === 'visualizer'
      ? t('commandPalette.pickVisualizer', '选择可视化')
      : mode === 'queue'
        ? '搜索队列'
        : mode === 'subtitles'
          ? '字幕调节'
          : mode === 'volume'
            ? '音量条'
            : mode === 'sleep-timer'
              ? '睡眠定时'
              : null;

  const inputPlaceholder =
    mode === 'visualizer'
      ? '输入以筛选，然后点击或按回车'
      : mode === 'queue'
        ? '输入歌名或歌手筛选队列'
        : mode === 'volume'
          ? '输入 0-100 调节音量或拖动滑条'
          : mode === 'subtitles'
            ? '直接调整上方字幕设置'
            : mode === 'sleep-timer'
              ? '输入分钟数后按回车（如 30），或点击上方预设'
              : t('commandPalette.idlePlaceholders.0', '随便输入试试，这里有很多命令可以使用');

  const headerRow = (
    <div
      className={`flex items-center gap-3 px-4 py-3 ${isCapsuleFrame ? 'border-t' : 'border-b'}`}
      style={{ borderColor: isDaylight ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.10)' }}
    >
      <Search size={18} className="shrink-0 opacity-45" />
      {modeChipLabel && (
        <div
          className={`flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium transition-all ${
            isDaylight ? 'bg-zinc-100 border-zinc-200 text-zinc-800' : 'bg-zinc-800/80 border-zinc-700 text-zinc-200'
          }`}
          style={{ borderColor: isDaylight ? 'rgba(0,0,0,0.1)' : 'rgba(255,255,255,0.15)' }}
        >
          <span>{modeChipLabel}</span>
          <button
            type="button"
            onClick={() => onClearMode?.()}
            className="opacity-60 transition-opacity hover:opacity-100"
            aria-label={t('ui.clearActiveCommand', '清除')}
          >
            <X size={12} />
          </button>
        </div>
      )}
      <input
        ref={inputRef}
        type="text"
        value={query}
        onChange={(e) => {
          setShowAll(false);
          setQuery(e.target.value);
        }}
        placeholder={inputPlaceholder}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        className="min-w-0 flex-1 bg-transparent py-2 text-sm outline-none placeholder:opacity-45"
        style={{ color: 'var(--text-primary)' }}
      />
      <button
        type="button"
        onClick={() => {
          if (mode !== 'all') {
            onClearMode?.();
          } else {
            setShowAll((v) => !v);
            setQuery('');
          }
          requestAnimationFrame(() => inputRef.current?.focus());
        }}
        className={`rounded-full p-2 transition-colors ${showAll ? itemActiveBg : (isDaylight ? 'hover:bg-black/10' : 'hover:bg-white/10')}`}
        aria-label={t('commandPalette.showAllCommands', '显示全部命令')}
        title={t('commandPalette.showAllCommands', '显示全部命令')}
      >
        <CircleHelp size={17} />
      </button>
      <button
        type="button"
        onClick={onClose}
        className={`rounded-full p-2 transition-colors ${isDaylight ? 'hover:bg-black/10' : 'hover:bg-white/10'}`}
        aria-label={t('commandPalette.close', '关闭命令面板')}
      >
        <X size={16} />
      </button>
    </div>
  );

  const bodyStyle = isCapsuleFrame ? { height: capsuleBodyHeight(capsuleFrame) } : undefined;
  const currentVisualizerLabel = getVisualizerModeLabel(visualizerMode, t);

  const bodyBox = mode === 'visualizer' ? (
    <div
      data-testid="yoyo-visualizer-picker"
      className={`flex flex-col overflow-hidden ${isCapsuleFrame ? '' : 'h-[min(496px,50vh)]'}`}
      style={bodyStyle}
    >
      <div
        className="flex shrink-0 items-center justify-between gap-3 border-b px-4 py-2.5 text-xs"
        style={{ borderColor: isDaylight ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.10)' }}
      >
        <div className="flex items-center gap-2 font-medium">
          <LayoutGrid size={14} className="opacity-65" />
          <span>{t('commandPalette.pickVisualizer', '选择可视化')}</span>
        </div>
        <div className="flex items-center gap-3 opacity-70">
          <span>{`当前: ${currentVisualizerLabel}`}</span>
          <label className="flex cursor-pointer select-none items-center gap-1.5">
            <span>选择后保持打开</span>
            <input
              type="checkbox"
              checked={keepOpen}
              onChange={(e) => setKeepOpen(e.target.checked)}
              className="h-3.5 w-3.5 cursor-pointer accent-[var(--st-accent)]"
            />
          </label>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {filteredVisualizers.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-6 py-12 text-center opacity-50">
            <Command size={26} />
            <div className="text-sm">{t('commandPalette.noMatches', '没有匹配的歌词样式')}</div>
          </div>
        ) : (
          filteredVisualizers.map((item, idx) => {
            const isSelected = idx === activeIdx;
            const isActive = item.mode === visualizerMode;
            return (
              <button
                key={item.mode}
                ref={isSelected ? activeRowRef : undefined}
                type="button"
                data-visualizer-mode={item.mode}
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => {
                  onSelectVisualizer(item.mode);
                  if (!keepOpen) onClose();
                }}
                className={`flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left transition-colors ${
                  isSelected ? itemActiveBg : itemIdleBg
                }`}
              >
                <div
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border"
                  style={{ borderColor: panelBorderColor, color: theme.accentColor }}
                >
                  <Sparkles size={16} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{item.title}</div>
                  <div className="mt-0.5 truncate text-xs opacity-50">{item.description}</div>
                </div>
                {isActive ? (
                  <Check size={15} className="shrink-0" style={{ color: theme.accentColor }} />
                ) : isSelected ? (
                  <div className="hidden shrink-0 items-center gap-1 text-xs opacity-45 sm:flex">
                    <CornerDownLeft size={13} />
                    <span>执行</span>
                  </div>
                ) : null}
              </button>
            );
          })
        )}
      </div>
    </div>
  ) : mode === 'queue' ? (
    <div
      data-testid="yoyo-palette-queue-view"
      className={`flex flex-col overflow-hidden ${isCapsuleFrame ? '' : 'h-[min(496px,50vh)]'}`}
      style={bodyStyle}
    >
      <div
        className="flex shrink-0 items-center justify-between gap-3 border-b px-4 py-2.5 text-xs"
        style={{ borderColor: isDaylight ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.10)' }}
      >
        <div className="flex items-center gap-2 font-medium">
          <ListMusic size={14} className="opacity-65" />
          <span>{t('ui.queue', '播放队列')}</span>
        </div>
        <span className="opacity-60">{`${filteredQueue.length} 首`}</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {filteredQueue.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-6 py-12 text-center opacity-50">
            <ListMusic size={26} />
            <div className="text-sm">没有匹配的歌曲</div>
          </div>
        ) : (
          filteredQueue.map((track, idx) => {
            const isSelected = idx === activeIdx;
            const isActive = track.id === currentTrackId;
            return (
              <button
                key={track.id}
                ref={isSelected ? activeRowRef : undefined}
                type="button"
                data-queue-track-id={track.id}
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => {
                  onSelectTrack(track.id);
                  onClose();
                }}
                className={`flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition-colors ${
                  isSelected ? itemActiveBg : itemIdleBg
                }`}
              >
                <div
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border"
                  style={{ borderColor: panelBorderColor, color: isActive ? theme.accentColor : undefined }}
                >
                  <Disc size={16} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{track.title}</div>
                  {track.artist && <div className="mt-0.5 truncate text-xs opacity-50">{track.artist}</div>}
                </div>
                {isActive && <Check size={15} className="shrink-0" style={{ color: theme.accentColor }} />}
              </button>
            );
          })
        )}
      </div>
    </div>
  ) : mode === 'subtitles' ? (
    <div
      data-testid="yoyo-palette-subtitles-view"
      className={`flex flex-col overflow-hidden ${isCapsuleFrame ? '' : 'h-[min(496px,50vh)]'}`}
      style={bodyStyle}
    >
      <div className="min-h-0 flex-1 overflow-hidden">
        <SubtitleSettingsSurfaceView
          isDaylight={isDaylight}
          theme={theme}
          onOpenMoreSettings={() => {
            onClose();
            onOpenVisPlayground();
          }}
        />
      </div>
    </div>
  ) : mode === 'volume' ? (
    <div
      data-testid="yoyo-palette-volume-view"
      className={`flex flex-col justify-end overflow-hidden ${isCapsuleFrame ? '' : 'h-[min(240px,36vh)]'}`}
      style={bodyStyle}
    >
      <div className="flex min-h-0 flex-1 flex-col justify-end px-4 py-4">
        <CommandPaletteVolumeControl
          isDaylight={isDaylight}
          inputEdge="bottom"
          isMuted={isMuted}
          query={query}
          theme={theme}
          volume={volume}
          onQueryChange={setQuery}
          onVolumeChange={onVolumeChange}
          onVolumePreview={onVolumePreview}
          onToggleMute={onToggleMute}
        />
      </div>
    </div>
  ) : mode === 'sleep-timer' ? (
    <div
      data-testid="yoyo-palette-sleep-timer-view"
      className={`flex flex-col justify-between overflow-y-auto ${isCapsuleFrame ? '' : 'h-[min(360px,46vh)]'}`}
      style={bodyStyle}
    >
      <div className="min-h-0 flex-1">
        <SleepTimerSurfaceView
          isDaylight={isDaylight}
          theme={theme}
          enabled={sleepState.sleepTimerEnabled}
          hours={sleepState.sleepTimerHours}
          minutes={sleepState.sleepTimerMinutes}
          deadlineMs={sleepState.sleepTimerDeadlineMs}
          queryFeedback={sleepQueryFeedback}
          onEnabledChange={(en) => {
            if (en) onTogglePauseAfterTrack(false);
            sleepState.handleToggleSleepTimer(en);
          }}
          onHoursChange={sleepState.handleSetSleepTimerHours}
          onMinutesChange={sleepState.handleSetSleepTimerMinutes}
        />
      </div>
      <div
        className="flex flex-wrap items-center justify-center gap-2 border-t px-4 py-3"
        style={{ borderColor: isDaylight ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.10)' }}
      >
        {[15, 30, 45, 60].map((m) => {
          const isActive =
            !pauseAfterTrack &&
            sleepState.sleepTimerEnabled &&
            sleepState.sleepTimerHours === 0 &&
            sleepState.sleepTimerMinutes === m;
          return (
            <button
              key={m}
              type="button"
              data-testid={`yoyo-sleep-preset-${m}`}
              onClick={() => {
                onTogglePauseAfterTrack(false);
                sleepState.handleSetSleepTimerHours(0);
                sleepState.handleSetSleepTimerMinutes(m);
                sleepState.handleToggleSleepTimer(true);
                setSleepQueryFeedback(null);
              }}
              className={`rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                isActive
                  ? isDaylight
                    ? 'border-zinc-900 bg-zinc-900 text-white'
                    : 'border-white bg-white text-zinc-950'
                  : isDaylight
                    ? 'border-black/12 bg-black/[0.04] text-zinc-800 hover:bg-black/[0.08]'
                    : 'border-white/14 bg-white/[0.06] text-zinc-100 hover:bg-white/[0.12]'
              }`}
            >
              {m} 分钟
            </button>
          );
        })}
        <button
          type="button"
          data-testid="yoyo-sleep-after-track-btn"
          onClick={() => {
            const next = !pauseAfterTrack;
            if (next && sleepState.sleepTimerEnabled) {
              sleepState.handleToggleSleepTimer(false);
            }
            onTogglePauseAfterTrack(next);
            setSleepQueryFeedback(null);
          }}
          className={`rounded-full border px-3 py-1.5 text-xs font-medium transition ${
            pauseAfterTrack
              ? isDaylight
                ? 'border-zinc-900 bg-zinc-900 text-white'
                : 'border-white bg-white text-zinc-950'
              : isDaylight
                ? 'border-black/12 bg-black/[0.04] text-zinc-800 hover:bg-black/[0.08]'
                : 'border-white/14 bg-white/[0.06] text-zinc-100 hover:bg-white/[0.12]'
          }`}
        >
          播完当前曲暂停
        </button>
        {(sleepState.sleepTimerEnabled || pauseAfterTrack) && (
          <button
            type="button"
            data-testid="yoyo-sleep-cancel-btn"
            onClick={() => {
              if (sleepState.sleepTimerEnabled) sleepState.handleToggleSleepTimer(false);
              if (pauseAfterTrack) onTogglePauseAfterTrack(false);
              setSleepQueryFeedback(null);
            }}
            className={`rounded-full border px-3 py-1.5 text-xs font-medium transition ${
              isDaylight
                ? 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
                : 'border-red-500/30 bg-red-950/40 text-red-300 hover:bg-red-950/70'
            }`}
          >
            取消定时
          </button>
        )}
      </div>
    </div>
  ) : (
    <div
      data-testid="command-palette-body"
      className={`overflow-y-auto p-2 ${isCapsuleFrame ? '' : 'h-[min(496px,50vh)]'} ${
        isReversedList ? 'flex flex-col-reverse' : ''
      }`}
      style={bodyStyle}
    >
      {filtered.length === 0 ? (
        <div className="flex h-full flex-col items-center justify-center gap-2 px-6 py-12 text-center opacity-50">
          <Command size={26} />
          <div className="text-sm">{t('commandPalette.empty', '没有匹配的命令')}</div>
        </div>
      ) : (
        filtered.map((item, idx) => {
          const isActive = idx === activeIdx;
          return (
            <button
              key={item.id}
              ref={isActive ? activeRowRef : undefined}
              type="button"
              onMouseEnter={() => setActiveIdx(idx)}
              onClick={() => {
                item.run();
                if (!item.keepOpenOnRun) onClose();
              }}
              className={`flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left transition-colors ${
                isActive ? itemActiveBg : itemIdleBg
              }`}
            >
              <div
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border"
                style={{ borderColor: panelBorderColor, color: theme.accentColor }}
              >
                {item.icon}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm font-medium">{item.title}</span>
                  {item.alias && (
                    <span
                      className={`shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[10px] ${
                        isDaylight ? 'bg-black/8 text-zinc-700' : 'bg-white/10 text-zinc-200'
                      }`}
                    >
                      {item.alias}
                    </span>
                  )}
                  <span className="shrink-0 rounded-full px-2 py-0.5 text-[10px] uppercase tracking-[0.12em] opacity-50">
                    {item.group}
                  </span>
                </div>
                {item.subtitle && (
                  <div className="mt-0.5 truncate text-xs opacity-50">{item.subtitle}</div>
                )}
              </div>
              {isActive && (
                <div className="hidden shrink-0 items-center gap-1 text-xs opacity-45 sm:flex">
                  <CornerDownLeft size={13} />
                  <span>执行</span>
                </div>
              )}
            </button>
          );
        })
      )}
    </div>
  );

  const panelBox = (
    <div
      className={`overflow-hidden rounded-3xl border shadow-2xl ${panelBg}`}
      data-testid="command-palette-panel"
      style={{ borderColor: panelBorderColor, color: 'var(--text-primary)' }}
    >
      {isCapsuleFrame ? (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.16, delay: 0.06 }}
        >
          {bodyBox}
          {headerRow}
        </motion.div>
      ) : (
        <>
          {headerRow}
          {bodyBox}
        </>
      )}
    </div>
  );

  if (capsuleFrame) {
    return (
      <CommandPaletteCapsuleFrame
        frame={capsuleFrame}
        exitFrame={capsuleExitFrameRef.current ?? capsuleFrame}
        isOpen={isOpen}
        hasClearBackdrop={false}
        backdropStyle={overlayBackdrop}
        onClose={onClose}
        pinnedRow={pinnedRow}
        panel={panelBox}
        onOpened={() => {}}
      />
    );
  }

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          data-folia-keyboard-window="true"
          className="fixed inset-0 z-[150] flex items-start justify-center px-4 pt-[18vh] backdrop-blur-md"
          style={overlayBackdrop}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onMouseDown={onClose}
        >
          <motion.div
            className="w-full max-w-2xl"
            initial={{ opacity: 0, y: 18, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 18, scale: 0.98 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
            onMouseDown={(event) => event.stopPropagation()}
          >
            {panelBox}
            {pinnedRow}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
