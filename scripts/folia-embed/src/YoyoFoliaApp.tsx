import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useMotionValue } from 'framer-motion';
import { useShallow } from 'zustand/react/shallow';
import { useTranslation } from 'react-i18next';
import { AlignJustify, ArrowLeft, Command, Disc, FileText, Filter, FolderOpen, ListMusic, Mic, Moon, Music, Palette, Search, Shuffle, SlidersHorizontal, Sparkles, Sun, Volume2, VolumeX, Wand2, X } from 'lucide-react';
import i18n from '../i18n/config';
import { PlayerState, type AudioBands, type DualTheme, type Line, type LyricData, type SongResult, type Theme, type ThemeMode, type VisualizerBackgroundMode } from '../types';
import { BASE_DUAL_THEME, DAYLIGHT_THEME, DEFAULT_THEME } from '../services/baseThemes';
import { buildThemeSourceModel } from '../hooks/themeControllerState';
import { buildAppStyle } from '../components/app/presentation/buildAppStyle';
import { SettingsKitThemeContext, settingsTokens } from '../components/modal/settings/kit/kitTheme';
import { kitMotionTokens, kitTransition, useKitReducedMotion } from '../components/modal/settings/kit/motion';
import { PANEL_SLIDE_CLAMP_PX, PANEL_SLIDE_TRACK_BASE_PX, PANEL_SLIDE_TRIGGER_PX } from '../utils/panelSlideGesture';
import { panelTokens } from '../components/panelTab/shell/panelTheme';
import { usePlayerBottomBarBottomPx } from '../hooks/usePlayerBottomBarBottomPx';
import { effectiveKeyCode, hasBlockingWindow, hasOpenSheet, isSliderKey, isTextEntryTarget } from '../utils/keyboardTargets';
import { isMacPlatform } from '../utils/platform';
import { useVisualizerSettingsStore, selectVisualizerSettingsSnapshot } from '../stores/useVisualizerSettingsStore';
import { useThemeSettingsStore } from '../stores/useThemeSettingsStore';
import { useTypographySettingsStore } from '../stores/useTypographySettingsStore';
import { useLyricSettingsStore } from '../stores/useLyricSettingsStore';
import { useAudioSettingsStore } from '../stores/useAudioSettingsStore';
import { useSettingsModalStore } from '../stores/useSettingsModalStore';
import { useThemeQuickEditorStore } from '../stores/useThemeQuickEditorStore';
import { useBottomDockStore } from '../stores/useBottomDockStore';
import { useAppViewStore } from '../stores/useAppViewStore';
import { usePlayerChromeSettingsStore } from '../stores/usePlayerChromeSettingsStore';
import { setStatusMessage, useStatusToasts } from '../stores/useStatusMessageStore';
import { currentTime as motionCurrentTime } from '../stores/motionSignals';
import { StatusToast } from '../components/app/dialogs/StatusToast';
import { TrackEndCountdownHost } from '../components/app/overlays/now-playing-toast/TrackEndCountdownHost';
import { useTrackEndCountdownStore } from '../components/app/overlays/now-playing-toast/trackEndCountdownStore';
import { useRandomVisualizerMode } from '../hooks/useRandomVisualizerMode';
import { useSleepTimer } from '../hooks/useSleepTimer';
import { selectSleepTimerSnapshot, useSleepTimerStore } from '../stores/useSleepTimerStore';
import AudioEqualizerDialog from '../components/panelTab/AudioEqualizerDialog';
import LyricsTimelineModal from '../components/modal/LyricsTimelineModal';
import { useVisualizerBackgroundConfig } from '../components/visualizer/useVisualizerBackgroundConfig';
import { useVisualizerTunings } from '../components/visualizer/useVisualizerTunings';
import { useTuningDrafts } from '../components/visualizer/window/useTuningDrafts';
import VisualizerRenderer from '../components/visualizer/VisualizerRenderer';
import FloatingPlayerControls from '../components/FloatingPlayerControls';
import NowPlayingToast from '../components/app/overlays/NowPlayingToast';
import PanelShell from '../components/panelTab/shell/PanelShell';
import PanelHandle from '../components/panelTab/shell/PanelHandle';
import SongHeader from '../components/panelTab/shell/SongHeader';
import SongActions from '../components/panelTab/shell/SongActions';
import TabDock, { type DockTab } from '../components/panelTab/shell/TabDock';
import YoyoControlsTab from './YoyoControlsTab';
import LyricTimelineOffsetControl from '../components/panelTab/LyricTimelineOffsetControl';
import VisPlayground from '../components/visualizer/window/VisPlayground';
import ThemePark from '../components/modal/ThemePark';
import ThemeQuickEditor from '../components/panelTab/ThemeQuickEditor';
import LyricFileDialog from '../components/panelTab/LyricFileDialog';
import LyricFilterSettingsModal, { type LyricFilterDraft } from '../components/modal/LyricFilterSettingsModal';
import { LyricParserFactory } from '../utils/lyrics/LyricParserFactory';
import {
  getCachedSongAiTheme,
  isAiThemeConfigured,
  loadAiThemeConfig,
  requestAiTheme,
  saveAiThemeConfig,
  saveCachedSongAiTheme,
  type AiThemeConfig,
} from './aiThemeService';
import { AiThemeSettingsModal } from './AiThemeSettingsModal';
import { autoMatchBestLyric } from '../utils/lyrics/autoMatchBestLyric';
import { buildFoliaLyricDocument, serializeFoliaLyricDocument } from '../utils/lyrics/foliaLyricDocument';
import { serializeEnhancedLrc } from '../utils/lyrics/enhancedLrcSerializer';
import { decodeLyricFileBytes } from '../utils/lyrics/lyricFileDecoding';
import { applyLyricLineRules, compileLyricLineRules } from '../utils/lyrics/lyricLineRules';
import {
  applyLyricStaffPolicy,
  DEFAULT_LYRIC_STAFF_ABSORB_MODE,
  DEFAULT_LYRIC_STAFF_MIN_DWELL_SECONDS,
  DEFAULT_LYRIC_STAFF_POLICY,
} from '../utils/lyrics/staffCreditsPolicy';
import { ensureLyricDataRenderHints } from '../utils/lyrics/renderHints';
import { findLatestActiveLineIndex } from '../utils/appPlaybackHelpers';
import { YoyoLyricMatchModal } from './YoyoLyricModals';
import { CommandPaletteOverlay, type PaletteMode, type PaletteStemItem, type PaletteTrackItem } from './CommandPaletteOverlay';
import { extractDualThemeFromCover } from './themeFromCover';

interface YoyoBridgeSnapshot {
  open: boolean;
  lang: string;
  trackId: string;
  title: string;
  artist: string;
  coverUrl: string;
  liked: boolean;
  paused: boolean;
  duration: number;
  currentTime: number;
  volume: number;
  muted: boolean;
  loopMode: 'all' | 'one' | 'shuffle';
  stemMode: string;
  stems: PaletteStemItem[];
  lyrics: Array<{ t: number; text: string }>;
  rawLyrics?: string;
  fiaLyrics?: string;
  aligning?: boolean;
  alignBusyOther?: boolean;
  playlist: Array<PaletteTrackItem & { coverUrl: string; liked: boolean }>;
}

interface YoyoBridgeFrame {
  currentTime: number;
  paused: boolean;
  power: number;
  bass: number;
  lowMid: number;
  mid: number;
  vocal: number;
  treble: number;
  spectrum: Uint8Array | null;
}

interface YoyoBridge {
  getSnapshot: () => YoyoBridgeSnapshot;
  getFrame: () => YoyoBridgeFrame;
  subscribe: (cb: (snap: YoyoBridgeSnapshot) => void) => () => void;
  close: () => void;
  togglePlay: () => void;
  prev: () => void;
  next: () => void;
  seek: (sec: number) => void;
  setVolume: (v: number) => void;
  toggleMute: () => void;
  cycleLoop: () => void;
  setStem: (id: string) => void;
  toggleLike: () => void;
  selectTrack: (id: string) => void;
  setEqualizer?: (enabled: boolean, gains: number[]) => void;
  shuffle?: () => void;
  saveLyrics?: (lrcText: string, fiaText: string) => Promise<boolean>;
  alignLyrics?: () => Promise<{ ok: boolean; status?: string; device_mode?: string; error?: string }>;
}

const CUSTOM_THEME_KEY = 'yoyo_folia_custom_theme';
const BG_MODE_KEY = 'yoyo_folia_bg_mode';
const DAYLIGHT_KEY = 'yoyo_folia_daylight';
const LYRIC_OFFSET_KEY = 'yoyo_folia_lyric_offset_ms';
const LYRIC_FILTER_KEY = 'yoyo_folia_lyric_filter';

const DEFAULT_LYRIC_FILTER: LyricFilterDraft = {
  rules: [],
  staffPolicy: DEFAULT_LYRIC_STAFF_POLICY,
  staffMinDwellSeconds: DEFAULT_LYRIC_STAFF_MIN_DWELL_SECONDS,
  staffAbsorbMode: DEFAULT_LYRIC_STAFF_ABSORB_MODE,
  staffPattern: '',
};

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, val: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {}
}

function getBridge(): YoyoBridge | null {
  try {
    return (window.parent as unknown as { __YOYO_IMMERSIVE_BRIDGE__?: YoyoBridge })?.__YOYO_IMMERSIVE_BRIDGE__ ?? null;
  } catch {
    return null;
  }
}

function buildFoliaLyricData(
  rawLyrics: Array<{ t: number; text: string }>,
  durationSec: number,
): LyricData | null {
  if (!rawLyrics.length) return null;
  const lines: Line[] = rawLyrics.map((entry, idx) => {
    const nextStart = idx + 1 < rawLyrics.length ? rawLyrics[idx + 1].t : Math.max(entry.t + 5, durationSec || entry.t + 6);
    const endTime = Math.max(entry.t + 0.4, nextStart - 0.08);
    const text = entry.text || '';
    const chars = Array.from(text);
    const dur = Math.max(0.3, endTime - entry.t);
    const words = chars.length
      ? chars.map((ch, cIdx) => ({
          text: ch,
          startTime: entry.t + (dur * cIdx) / chars.length,
          endTime: entry.t + (dur * (cIdx + 1)) / chars.length,
        }))
      : [];
    return {
      startTime: entry.t,
      endTime,
      fullText: text,
      words,
    };
  });
  return {
    lines,
    isWordByWord: false,
  };
}

function downloadTextFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function toSongResult(item: { id: string; title: string; artist: string; coverUrl?: string }): SongResult {
  return {
    id: item.id,
    name: item.title || 'Unknown',
    artists: [{ id: 'yoyo-artist', name: item.artist || 'YoYo RVC' }],
    album: { id: 'yoyo-album', name: 'YoYo RVC Studio', picUrl: item.coverUrl || '' },
    dt: 0,
  } as unknown as SongResult;
}

export const YoyoFoliaApp: React.FC = () => {
  const { t } = useTranslation();
  const reduced = useKitReducedMotion();
  const bridge = getBridge();

  const [snapshot, setSnapshot] = useState<YoyoBridgeSnapshot>(() => (
    bridge?.getSnapshot() ?? {
      open: true,
      lang: 'zh-CN',
      trackId: '',
      title: 'YoYo RVC Studio',
      artist: '',
      coverUrl: '/covers/studio.webp',
      liked: false,
      paused: true,
      duration: 0,
      currentTime: 0,
      volume: 1,
      muted: false,
      loopMode: 'all',
      stemMode: 'mix',
      stems: [],
      lyrics: [],
      playlist: [],
    }
  ));

  const [isDaylight, setIsDaylight] = useState<boolean>(() => readJson<boolean>(DAYLIGHT_KEY, false));
  const [bgMode, setBgMode] = useState<ThemeMode>(() => readJson<ThemeMode>(BG_MODE_KEY, 'ai'));
  const [customDualTheme, setCustomDualTheme] = useState<DualTheme | null>(() => readJson<DualTheme | null>(CUSTOM_THEME_KEY, null));
  const [coverDualTheme, setCoverDualTheme] = useState<DualTheme>(BASE_DUAL_THEME);
  const [songAiDualTheme, setSongAiDualTheme] = useState<DualTheme | null>(null);
  const [aiConfig, setAiConfig] = useState<AiThemeConfig>(() => loadAiThemeConfig());
  const [aiSettingsOpen, setAiSettingsOpen] = useState(false);
  const [isGeneratingTheme, setIsGeneratingTheme] = useState(false);
  const aiGenSeqRef = useRef(0);
  const [lyricOffsetMs, setLyricOffsetMs] = useState<number>(() => readJson<number>(LYRIC_OFFSET_KEY, 0));

  const [panelOpen, setPanelOpen] = useState(false);
  const [panelTab, setPanelTab] = useState<'cover' | 'controls'>('controls');
  const [playlistOpen, setPlaylistOpen] = useState(false);
  const [rightPanelHeight, setRightPanelHeight] = useState<number | null>(null);
  const [chromeHidden, setChromeHidden] = useState(false);
  const [leftGuideVisible, setLeftGuideVisible] = useState(false);
  const [leftDragging, setLeftDragging] = useState(false);
  const leftSlideRef = useRef<{ startX: number; startY: number; triggered: boolean } | null>(null);
  const leftSuppressClickRef = useRef(false);
  const leftBtnRef = useRef<HTMLButtonElement | null>(null);
  const leftTrackFillRef = useRef<HTMLDivElement | null>(null);
  const leftTrackIconRef = useRef<HTMLDivElement | null>(null);
  const bottomBarBottomPx = usePlayerBottomBarBottomPx();
  const [volumePopoverOpen, setVolumePopoverOpen] = useState(false);
  const [volumeAnchor, setVolumeAnchor] = useState<{ left: number; bottom: number } | null>(null);
  const volumeCloseTimerRef = useRef<number | null>(null);
  const volumeDraggingRef = useRef(false);
  const prevAligningRef = useRef(false);
  const lastToastedTrackRef = useRef('');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteMode, setPaletteMode] = useState<PaletteMode>('all');
  const [lyricsTimelineOpen, setLyricsTimelineOpen] = useState(false);
  const isTrackEndCountdownActive = useTrackEndCountdownStore((s) => s.active);
  const [topHover, setTopHover] = useState(false);
  const [pauseAfterTrack, setPauseAfterTrack] = useState(false);
  const pauseAfterTrackIdRef = useRef<string>('');
  const pauseAfterSawNearEndRef = useRef<boolean>(false);
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number | null>(null);
  const sleepTimer = useSleepTimerStore(useShallow(selectSleepTimerSnapshot));

  const [visPlaygroundOpen, setVisPlaygroundOpen] = useState(false);
  const [visPlaygroundSection, setVisPlaygroundSection] = useState<'common' | 'background' | 'visualizer' | 'subtitle' | 'global'>('visualizer');
  const [themeParkOpen, setThemeParkOpen] = useState(false);
  const [lyricMatchOpen, setLyricMatchOpen] = useState(false);
  const [lyricFileOpen, setLyricFileOpen] = useState(false);
  const [lyricFilterOpen, setLyricFilterOpen] = useState(false);
  const [isAutoMatching, setIsAutoMatching] = useState(false);
  const statusToasts = useStatusToasts();
  const [lyricFilter, setLyricFilter] = useState<LyricFilterDraft>(() => readJson<LyricFilterDraft>(LYRIC_FILTER_KEY, DEFAULT_LYRIC_FILTER));
  const [parsedFoliaLyrics, setParsedFoliaLyrics] = useState<LyricData | null>(null);

  const visSettings = useVisualizerSettingsStore(useShallow(selectVisualizerSettingsSnapshot));
  const setVisualizerMode = useVisualizerSettingsStore((s) => s.handleSetVisualizerMode);
  const setVisualizerOpacity = useVisualizerSettingsStore((s) => s.handleSetVisualizerOpacity);
  const setVisualizerBackgroundMode = useVisualizerSettingsStore((s) => s.handleSetVisualizerBackgroundMode);
  const handleToggleRandomVisualizerModePerSong = useVisualizerSettingsStore((s) => s.handleToggleRandomVisualizerModePerSong);

  const typography = useTypographySettingsStore(useShallow((s) => ({
    fontStyle: s.lyricsFontStyle,
    fontScale: s.lyricsFontScale,
    subtitleFontScale: s.subtitleFontScale,
    fontWeight: s.lyricsFontWeight,
    customFontFamily: s.lyricsCustomFont?.family ?? null,
    customFontLabel: s.lyricsCustomFont?.label ?? null,
    fontFallbackFamilies: s.lyricsFontFallbackFamilies,
    subtitleFontInheritsLyrics: s.subtitleFontInheritsLyrics,
    subtitleFontStyle: s.subtitleFontStyle,
    subtitleFontWeight: s.subtitleFontWeight,
    subtitleFontFamily: s.subtitleFontFamily,
    subtitleFontFallbackFamilies: s.subtitleFontFallbackFamilies,
    setFontStyle: s.handleSetLyricsFontStyle,
    setFontScale: s.handleSetLyricsFontScale,
    setSubtitleFontScale: s.handleSetSubtitleFontScale,
    setFontWeight: s.handleSetLyricsFontWeight,
    setCustomFont: s.handleSetLyricsCustomFont,
    setFontFallbackFamilies: s.handleSetLyricsFontFallbackFamilies,
    setSubtitleFontInheritsLyrics: s.handleSetSubtitleFontInheritsLyrics,
    setSubtitleFontStyle: s.handleSetSubtitleFontStyle,
    setSubtitleFontWeight: s.handleSetSubtitleFontWeight,
    setSubtitleFontFamily: s.handleSetSubtitleFontFamily,
    setSubtitleFontFallbackFamilies: s.handleSetSubtitleFontFallbackFamilies,
  })));

  const lyricPrefs = useTypographySettingsStore(useShallow((s) => ({
    hideTranslationSubtitle: s.hidePlayerTranslationSubtitle,
    showSubtitleTranslation: s.showSubtitleTranslation,
    subtitleContentMode: s.subtitleContentMode,
    subtitleOverlayLayout: s.subtitleOverlayLayout,
    subtitleOverlayOpacity: s.subtitleOverlayOpacity,
    subtitleOverlayBackground: s.subtitleOverlayBackground,
    subtitleUpcomingLyricsBlur: s.subtitleUpcomingLyricsBlur,
    showHarmonySubtitle: s.showHarmonySubtitle,
    harmonySubtitleBackground: s.harmonySubtitleBackground,
    setHideTranslation: s.handleToggleHidePlayerTranslationSubtitle,
    setShowSubtitleTranslation: s.handleToggleShowSubtitleTranslation,
    setSubtitleContentMode: s.handleSetSubtitleContentMode,
    setSubtitleOverlayLayout: s.handleSetSubtitleOverlayLayout,
    setSubtitleOverlayOpacity: s.handleSetSubtitleOverlayOpacity,
    setSubtitleOverlayBackground: s.handleToggleSubtitleOverlayBackground,
    setSubtitleUpcomingLyricsBlur: s.handleToggleSubtitleUpcomingLyricsBlur,
    setShowHarmonySubtitle: s.handleToggleShowHarmonySubtitle,
    setHarmonySubtitleBackground: s.handleToggleHarmonySubtitleBackground,
  })));

  const useCoverColorBg = useThemeSettingsStore((s) => s.useCoverColorBg);
  const setUseCoverColorBg = useThemeSettingsStore((s) => s.handleToggleCoverColorBg);
  const [transparentBg, setTransparentBg] = useState(false);

  const eqSettings = useAudioSettingsStore((s) => s.audioEqualizerSettings);
  const settingsModalState = useSettingsModalStore((s) => s.settingsModalState);
  const closeSettingsModal = useSettingsModalStore((s) => s.closeSettings);

  const quickEditorOpen = useThemeQuickEditorStore((s) => s.isOpen);
  const playerControlSlotPrimary = usePlayerChromeSettingsStore((s) => s.playerControlSlotPrimary);
  const playerControlSlotSecondary = usePlayerChromeSettingsStore((s) => s.playerControlSlotSecondary);

  const backgroundConfig = useVisualizerBackgroundConfig();
  const visualizerTunings = useVisualizerTunings();
  const tuningDrafts = useTuningDrafts(visSettings as unknown as Record<string, unknown>);

  // Sync i18n language with parent YoYo Studio
  useEffect(() => {
    const lang = snapshot.lang || 'zh-CN';
    if (i18n.language !== lang) {
      void i18n.changeLanguage(lang.startsWith('zh') ? 'zh-CN' : 'en');
    }
  }, [snapshot.lang]);

  // Subscribe to parent bridge
  useEffect(() => {
    const b = getBridge();
    if (!b) return;
    setSnapshot(b.getSnapshot());
    return b.subscribe((next) => setSnapshot(next));
  }, []);

  useEffect(() => {
    if (!snapshot.open || !snapshot.trackId || snapshot.trackId === lastToastedTrackRef.current) return;
    lastToastedTrackRef.current = snapshot.trackId;
    setStatusMessage({ type: 'success', text: t('status.localMusicLoaded', '本地音乐已加载'), channel: 'playback-load' });
  }, [snapshot.open, snapshot.trackId, t]);

  // Forward Folia EQ settings to YoYo WebAudio BiquadFilters
  useEffect(() => {
    getBridge()?.setEqualizer?.(eqSettings.enabled, eqSettings.gains);
  }, [eqSettings.enabled, eqSettings.gains]);

  // Handle openSettings() triggered inside Folia's AppearanceSection / SongActions
  useEffect(() => {
    if (!settingsModalState.isOpen) return;
    if (settingsModalState.initialSubview === 'themePark') {
      setThemeParkOpen(true);
    } else {
      setVisPlaygroundSection(settingsModalState.initialVisualizerSection ?? 'visualizer');
      setVisPlaygroundOpen(true);
    }
    closeSettingsModal();
  }, [settingsModalState.isOpen, settingsModalState.requestSeq, settingsModalState.initialSubview, settingsModalState.initialVisualizerSection, closeSettingsModal]);

  // Reset hidden chrome on unmount so progress bar doesn't stay stuck hidden
  useEffect(() => () => {
    usePlayerChromeSettingsStore.setState({ hidePlayerProgressBar: false });
  }, []);

  // Measure the right panel's rendered height so the left playlist matches it symmetrically.
  useEffect(() => {
    if (!panelOpen) return;
    let ro: ResizeObserver | null = null;
    const raf = window.requestAnimationFrame(() => {
      const el = document.querySelector('[data-testid="unified-panel-surface"]');
      if (!el) return;
      const update = () => {
        const h = Math.round((el as HTMLElement).offsetHeight);
        if (h > 0) setRightPanelHeight(h);
      };
      update();
      ro = new ResizeObserver(update);
      ro.observe(el);
    });
    return () => {
      window.cancelAnimationFrame(raf);
      ro?.disconnect();
    };
  }, [panelOpen, panelTab]);

  const toggleChromeHidden = useCallback(() => {
    setChromeHidden((prev) => {
      const next = !prev;
      usePlayerChromeSettingsStore.setState({ hidePlayerProgressBar: next });
      setStatusMessage({ type: 'info', text: next ? '已隐藏界面控件，按 H 恢复' : '已显示界面控件', channel: 'player-chrome' });
      return next;
    });
  }, []);

  // Player-page keyboard shortcuts (Ctrl+K, Ctrl+P, Esc, Tab, Space, Arrows, P, H, S)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const primary = isMacPlatform
        ? (e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey)
        : (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey);

      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteMode('all');
        setPaletteOpen((v) => !v);
        return;
      }
      if (primary && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setPlaylistOpen((v) => !v);
        return;
      }

      if (isTextEntryTarget(e.target) || isSliderKey(e)) {
        return;
      }

      const anyModalOpen = paletteOpen
        || visPlaygroundOpen
        || themeParkOpen
        || quickEditorOpen
        || lyricMatchOpen
        || lyricFileOpen
        || lyricFilterOpen
        || lyricsTimelineOpen
        || aiSettingsOpen
        || hasOpenSheet()
        || hasBlockingWindow();

      if (e.key === 'Escape' && !e.repeat) {
        if (aiSettingsOpen) {
          e.preventDefault();
          setAiSettingsOpen(false);
          return;
        }
        if (volumePopoverOpen) {
          e.preventDefault();
          setVolumePopoverOpen(false);
          return;
        }
        if (anyModalOpen) {
          return;
        }
        if (playlistOpen || panelOpen) {
          e.preventDefault();
          setPlaylistOpen(false);
          setPanelOpen(false);
          return;
        }
        if (document.fullscreenElement) {
          return;
        }
        e.preventDefault();
        bridge?.close();
        return;
      }

      if (anyModalOpen) {
        return;
      }

      if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.repeat) {
        if (panelOpen) {
          e.preventDefault();
          setPanelTab((cur) => (cur === 'cover' ? 'controls' : 'cover'));
        }
        return;
      }

      switch (effectiveKeyCode(e)) {
        case 'Space':
          if (!e.ctrlKey && !e.altKey && !e.metaKey && snapshot.trackId) {
            e.preventDefault();
            bridge?.togglePlay();
          }
          break;
        case 'ArrowLeft':
          if (primary) {
            if (snapshot.playlist.length > 1) {
              e.preventDefault();
              bridge?.prev();
            }
          } else if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && snapshot.trackId) {
            e.preventDefault();
            const cur = bridge?.getFrame?.().currentTime ?? snapshot.currentTime;
            bridge?.seek(Math.max(0, cur - 5));
          }
          break;
        case 'ArrowRight':
          if (primary) {
            if (snapshot.playlist.length > 1) {
              e.preventDefault();
              bridge?.next();
            }
          } else if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && snapshot.trackId) {
            e.preventDefault();
            const cur = bridge?.getFrame?.().currentTime ?? snapshot.currentTime;
            const dur = snapshot.duration || 0;
            bridge?.seek(dur > 0 ? Math.min(dur, cur + 5) : cur + 5);
          }
          break;
        case 'KeyP':
          if (!e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && !e.repeat) {
            e.preventDefault();
            setPanelOpen((v) => !v);
          }
          break;
        case 'KeyH':
          if (!e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && !e.repeat) {
            e.preventDefault();
            toggleChromeHidden();
          }
          break;
        case 'KeyL':
          if (!e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && !e.repeat) {
            e.preventDefault();
            setLyricsTimelineOpen((v) => !v);
          }
          break;
        case 'KeyS':
          if (!e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && !e.repeat) {
            e.preventDefault();
            setPaletteMode('all');
            setPaletteOpen(true);
          }
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    bridge,
    snapshot.trackId,
    snapshot.playlist.length,
    snapshot.currentTime,
    snapshot.duration,
    volumePopoverOpen,
    panelOpen,
    playlistOpen,
    paletteOpen,
    visPlaygroundOpen,
    themeParkOpen,
    quickEditorOpen,
    lyricMatchOpen,
    lyricFileOpen,
    lyricFilterOpen,
    lyricsTimelineOpen,
    aiSettingsOpen,
    toggleChromeHidden,
  ]);

  // Genuine Folia sleep timer countdown hook
  useSleepTimer({
    enabled: sleepTimer.sleepTimerEnabled,
    hours: sleepTimer.sleepTimerHours,
    minutes: sleepTimer.sleepTimerMinutes,
    onExpireFallback: () => {
      const b = getBridge();
      if (b && !b.getSnapshot().paused) b.togglePlay();
      setStatusMessage({ type: 'info', text: '睡眠定时已到，已自动暂停播放', channel: 'sleep-timer' });
    },
  });

  // Live 1s countdown badge derived from store deadline
  useEffect(() => {
    if (!sleepTimer.sleepTimerEnabled || !sleepTimer.sleepTimerDeadlineMs) {
      setSleepRemainingSec(null);
      return;
    }
    const deadline = sleepTimer.sleepTimerDeadlineMs;
    const tick = () => {
      setSleepRemainingSec(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [sleepTimer.sleepTimerEnabled, sleepTimer.sleepTimerDeadlineMs]);

  // "Pause after current track" detection (track change OR single-loop wrap-around)
  useEffect(() => {
    if (!pauseAfterTrack) return;
    const targetId = pauseAfterTrackIdRef.current;
    if (!targetId) return;

    if (snapshot.trackId && snapshot.trackId !== targetId) {
      const b = getBridge();
      if (b && !b.getSnapshot().paused) b.togglePlay();
      setPauseAfterTrack(false);
      pauseAfterTrackIdRef.current = '';
      pauseAfterSawNearEndRef.current = false;
      setStatusMessage({ type: 'info', text: '已播完当前曲，自动暂停', channel: 'sleep-timer' });
      return;
    }

    if (snapshot.duration > 3 && snapshot.currentTime >= snapshot.duration - 1.2) {
      pauseAfterSawNearEndRef.current = true;
    } else if (pauseAfterSawNearEndRef.current && snapshot.currentTime < 1.5) {
      const b = getBridge();
      if (b && !b.getSnapshot().paused) b.togglePlay();
      setPauseAfterTrack(false);
      pauseAfterTrackIdRef.current = '';
      pauseAfterSawNearEndRef.current = false;
      setStatusMessage({ type: 'info', text: '已播完当前曲，自动暂停', channel: 'sleep-timer' });
    }
  }, [pauseAfterTrack, snapshot.trackId, snapshot.currentTime, snapshot.duration]);

  // Load cached AI theme when track changes
  useEffect(() => {
    if (aiConfig.autoApplyCached && snapshot.trackId) {
      setSongAiDualTheme(getCachedSongAiTheme(snapshot.trackId));
    } else {
      setSongAiDualTheme(null);
    }
  }, [snapshot.trackId, aiConfig.autoApplyCached]);

  // Extract cover color theme when cover changes
  useEffect(() => {
    let cancelled = false;
    void extractDualThemeFromCover(snapshot.coverUrl).then((dual) => {
      if (!cancelled) setCoverDualTheme(dual);
    });
    return () => {
      cancelled = true;
    };
  }, [snapshot.coverUrl]);

  const effectiveAiDualTheme = songAiDualTheme ?? coverDualTheme;

  // Active theme resolution
  const activeDualTheme: DualTheme = useMemo(() => {
    if (bgMode === 'custom' && customDualTheme) return customDualTheme;
    if (bgMode === 'default') return BASE_DUAL_THEME;
    return effectiveAiDualTheme;
  }, [bgMode, customDualTheme, effectiveAiDualTheme]);

  const activeTheme: Theme = useMemo(
    () => (isDaylight ? activeDualTheme.light : activeDualTheme.dark),
    [activeDualTheme, isDaylight],
  );

  // Sync ThemeQuickEditor context
  useEffect(() => {
    useThemeQuickEditorStore.setState({
      aiTheme: effectiveAiDualTheme,
      customTheme: customDualTheme,
      bgMode,
      coverUrl: snapshot.coverUrl || null,
      songTitle: snapshot.title || undefined,
      song: snapshot.trackId ? toSongResult({ ...snapshot, id: snapshot.trackId }) : null,
      isPureMusic: snapshot.lyrics.length === 0,
    });
  }, [effectiveAiDualTheme, customDualTheme, bgMode, snapshot]);

  // Write ALL CSS variables onto documentElement so React Portals (StudioWindow, Sheet, Equalizer, Modals) inherit them!
  const appStyle = useMemo(
    () => buildAppStyle({
      bgMode,
      isDaylight,
      theme: activeTheme,
      daylightTheme: DAYLIGHT_THEME,
      defaultTheme: DEFAULT_THEME,
      transparentBackground: transparentBg,
    }),
    [bgMode, isDaylight, activeTheme, transparentBg],
  );

  useLayoutEffect(() => {
    const root = document.documentElement;
    const vars: Record<string, string> = {
      ...(appStyle as Record<string, string>),
      ...(settingsTokens(isDaylight, activeTheme) as Record<string, string>),
      ...(kitMotionTokens(reduced) as Record<string, string>),
      '--pn-glass': isDaylight ? 'rgba(244, 244, 245, 0.86)' : 'rgba(24, 24, 27, 0.78)',
      '--pn-glass-line': isDaylight ? 'rgba(0, 0, 0, 0.12)' : 'rgba(255, 255, 255, 0.14)',
      '--pn-glass-shadow': isDaylight ? '0 4px 14px rgba(0, 0, 0, 0.14)' : '0 4px 14px rgba(0, 0, 0, 0.36)',
      '--yoyo-modal-win': isDaylight
        ? 'color-mix(in srgb, color-mix(in srgb, var(--bg-color, #f4f4f5) 28%, #f6f6f7) 84%, transparent)'
        : 'color-mix(in srgb, color-mix(in srgb, var(--bg-color, #18181b) 38%, #16161a) 78%, transparent)',
      '--yoyo-modal-side': isDaylight
        ? 'color-mix(in srgb, color-mix(in srgb, var(--bg-color, #ececef) 24%, #ededef) 76%, transparent)'
        : 'color-mix(in srgb, color-mix(in srgb, var(--bg-color, #121215) 34%, #111114) 72%, transparent)',
      '--yoyo-modal-card': isDaylight
        ? 'color-mix(in srgb, #ffffff 68%, transparent)'
        : 'color-mix(in srgb, var(--text-primary, #f4f4f5) 7%, transparent)',
      '--yoyo-modal-menu': isDaylight
        ? 'color-mix(in srgb, color-mix(in srgb, var(--bg-color, #ffffff) 18%, #ffffff) 94%, transparent)'
        : 'color-mix(in srgb, color-mix(in srgb, var(--bg-color, #222226) 30%, #222226) 92%, transparent)',
      '--yoyo-modal-pv': isDaylight
        ? 'color-mix(in srgb, var(--text-primary, #18181b) 6%, transparent)'
        : 'color-mix(in srgb, #000000 32%, transparent)',
      '--scrollbar-track': isDaylight ? '#e4e4e7' : '#18181b',
      '--scrollbar-thumb': isDaylight ? '#a1a1aa' : '#3f3f46',
      '--scrollbar-thumb-hover': isDaylight ? '#71717a' : '#52525b',
    };
    const keys = Object.keys(vars);
    keys.forEach((k) => {
      if (k.startsWith('--') && vars[k] !== undefined) {
        root.style.setProperty(k, String(vars[k]));
      }
    });
    root.style.colorScheme = isDaylight ? 'light' : 'dark';
    root.style.backgroundColor = String(vars['--bg-color'] || (isDaylight ? '#f5f5f4' : '#09090b'));
    root.style.color = String(vars['--text-primary'] || (isDaylight ? '#1c1917' : '#f4f4f5'));
  }, [appStyle, isDaylight, activeTheme, reduced]);

  // MotionValues for 60fps VisualizerRenderer & ProgressBar
  const mediaTimeMv = useMotionValue(0);
  const lyricTimeMv = useMotionValue(0);
  const audioEnergyMv = useMotionValue(0);
  const bassEnergyMv = useMotionValue(0);
  const lowMidEnergyMv = useMotionValue(0);
  const midEnergyMv = useMotionValue(0);
  const vocalEnergyMv = useMotionValue(0);
  const trebleEnergyMv = useMotionValue(0);
  const spectrumMv = useMotionValue<Uint8Array<ArrayBuffer>>(new Uint8Array(128));
  const [currentTimeState, setCurrentTimeState] = useState(0);

  const audioBands = useMemo<AudioBands>(() => ({
    bass: bassEnergyMv,
    lowMid: lowMidEnergyMv,
    mid: midEnergyMv,
    vocal: vocalEnergyMv,
    treble: trebleEnergyMv,
    spectrum: spectrumMv,
  }), [bassEnergyMv, lowMidEnergyMv, midEnergyMv, vocalEnergyMv, trebleEnergyMv, spectrumMv]);

  const lastUiSyncRef = useRef(0);

  useEffect(() => {
    if (!snapshot.open) return;
    let rafId = 0;
    const tick = (now: number) => {
      const b = getBridge();
      if (b) {
        const frame = b.getFrame();
        const shiftedTime = Math.max(0, frame.currentTime + lyricOffsetMs / 1000);
        mediaTimeMv.set(frame.currentTime);
        motionCurrentTime.set(frame.currentTime);
        lyricTimeMv.set(shiftedTime);
        audioEnergyMv.set(frame.power);
        bassEnergyMv.set(frame.bass);
        lowMidEnergyMv.set(frame.lowMid);
        midEnergyMv.set(frame.mid);
        vocalEnergyMv.set(frame.vocal);
        trebleEnergyMv.set(frame.treble);
        if (frame.spectrum) {
          spectrumMv.set(frame.spectrum as Uint8Array<ArrayBuffer>);
        }
        if (now - lastUiSyncRef.current > 45) {
          lastUiSyncRef.current = now;
          setCurrentTimeState(frame.currentTime);
        }
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [snapshot.open, lyricOffsetMs, lyricTimeMv, audioEnergyMv, bassEnergyMv, lowMidEnergyMv, midEnergyMv, vocalEnergyMv, trebleEnergyMv, spectrumMv]);

  // Keep bottom dock responsive layout updated
  useEffect(() => {
    const updateLayout = () => {
      useBottomDockStore.getState().setLayout(window.innerWidth < 960 ? 'compact' : 'desktop');
    };
    updateLayout();
    window.addEventListener('resize', updateLayout);
    return () => window.removeEventListener('resize', updateLayout);
  }, []);

  // Parse genuine .fia / LRC / TTML / YRC / QRC lyrics when track or raw lyrics change
  useEffect(() => {
    let cancelled = false;
    const raw = (snapshot.fiaLyrics || snapshot.rawLyrics || '').trim();
    if (!raw) {
      setParsedFoliaLyrics(buildFoliaLyricData(snapshot.lyrics, snapshot.duration));
      return;
    }
    void LyricParserFactory.parse({ type: 'local', lrcContent: raw })
      .then((parsed) => {
        if (cancelled) return;
        setParsedFoliaLyrics(parsed ?? buildFoliaLyricData(snapshot.lyrics, snapshot.duration));
      })
      .catch(() => {
        if (!cancelled) {
          setParsedFoliaLyrics(buildFoliaLyricData(snapshot.lyrics, snapshot.duration));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [snapshot.trackId, snapshot.fiaLyrics, snapshot.rawLyrics, snapshot.lyrics, snapshot.duration]);

  const lyricData = useMemo(() => {
    if (!parsedFoliaLyrics) return null;
    const compiled = compileLyricLineRules(lyricFilter.rules);
    const filtered = applyLyricStaffPolicy(applyLyricLineRules(parsedFoliaLyrics, compiled), {
      policy: lyricFilter.staffPolicy,
      minDwellSeconds: lyricFilter.staffMinDwellSeconds,
      absorbMode: lyricFilter.staffAbsorbMode,
      pattern: lyricFilter.staffPattern,
    });
    return ensureLyricDataRenderHints(filtered);
  }, [parsedFoliaLyrics, lyricFilter]);

  const displayedLines = lyricData?.lines ?? [];
  const currentLineIndex = useMemo(
    () => findLatestActiveLineIndex(displayedLines, currentTimeState + lyricOffsetMs / 1000),
    [displayedLines, currentTimeState, lyricOffsetMs],
  );

  const showLyricNotice = useCallback((msg: string, type: 'success' | 'info' | 'error' = 'success') => {
    setStatusMessage({ type, text: msg });
  }, []);

  const handleApplyMatchedLyrics = useCallback(async (lyrics: LyricData) => {
    const fiaDoc = buildFoliaLyricDocument(lyrics, {
      song: {
        title: snapshot.title,
        artist: snapshot.artist,
        durationMs: Math.round((snapshot.duration || 0) * 1000),
      },
      source: 'online',
      offsetMs: lyricOffsetMs,
    });
    const fiaText = serializeFoliaLyricDocument(fiaDoc);
    const lrcText = serializeEnhancedLrc(lyrics, {
      metadata: { title: snapshot.title, artist: snapshot.artist },
      includeTranslation: true,
      includeRomanization: true,
    });
    setParsedFoliaLyrics(lyrics);
    await bridge?.saveLyrics?.(lrcText, fiaText);
    showLyricNotice('已保存匹配歌词');
  }, [bridge, lyricOffsetMs, showLyricNotice, snapshot.artist, snapshot.duration, snapshot.title]);

  const handleAutoMatchLyrics = useCallback(async () => {
    if (!snapshot.title || isAutoMatching) return;
    setIsAutoMatching(true);
    showLyricNotice('正在自动匹配最佳歌词...');
    try {
      const res = await autoMatchBestLyric(
        snapshot.title,
        snapshot.artist || '',
        Math.round((snapshot.duration || 0) * 1000),
        { fallbackPriority: 'foreground' },
      );
      if (!res || res.isPureMusic || !res.lyrics) {
        showLyricNotice('未找到更优在线歌词，可尝试手动搜索');
        return;
      }
      await handleApplyMatchedLyrics(res.lyrics);
    } catch {
      showLyricNotice('自动匹配失败，请稍后重试');
    } finally {
      setIsAutoMatching(false);
    }
  }, [handleApplyMatchedLyrics, isAutoMatching, showLyricNotice, snapshot.artist, snapshot.duration, snapshot.title]);

  const handleImportLyricFile = useCallback(async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const content = await decodeLyricFileBytes(buf);
      const parsed = await LyricParserFactory.parse({ type: 'local', lrcContent: content });
      if (!parsed || !parsed.lines.length) {
        showLyricNotice('无法解析该歌词文件');
        return;
      }
      await handleApplyMatchedLyrics(parsed);
      setLyricFileOpen(false);
    } catch {
      showLyricNotice('导入歌词文件失败');
    }
  }, [handleApplyMatchedLyrics, showLyricNotice]);

  const handleExportLyricFile = useCallback((format: 'fia' | 'lrc') => {
    if (!lyricData?.lines.length) return;
    const baseName = (snapshot.title || 'lyrics').replace(/[<>:"/\\|?*]+/g, '_');
    if (format === 'fia') {
      const doc = buildFoliaLyricDocument(lyricData, {
        song: { title: snapshot.title, artist: snapshot.artist },
        source: 'imported',
        offsetMs: lyricOffsetMs,
      });
      downloadTextFile(`${baseName}.fia`, serializeFoliaLyricDocument(doc));
    } else {
      const lrc = serializeEnhancedLrc(lyricData, {
        metadata: { title: snapshot.title, artist: snapshot.artist },
        includeTranslation: true,
        includeRomanization: true,
      });
      downloadTextFile(`${baseName}.lrc`, lrc);
    }
  }, [lyricData, lyricOffsetMs, snapshot.artist, snapshot.title]);

  const currentSongObj = useMemo(
    () => (snapshot.trackId ? toSongResult({ ...snapshot, id: snapshot.trackId }) : null),
    [snapshot.trackId, snapshot.title, snapshot.artist, snapshot.coverUrl],
  );

  const playQueue = useMemo(
    () => snapshot.playlist.map((item) => toSongResult(item)),
    [snapshot.playlist],
  );

  const { prevTrack, nextTrack } = useMemo(() => {
    const list = snapshot.playlist;
    if (list.length <= 1) return { prevTrack: null, nextTrack: null };
    const idx = list.findIndex((item) => item.id === snapshot.trackId);
    if (idx < 0) return { prevTrack: list[list.length - 1], nextTrack: list[0] };
    return {
      prevTrack: list[(idx - 1 + list.length) % list.length],
      nextTrack: list[(idx + 1) % list.length],
    };
  }, [snapshot.playlist, snapshot.trackId]);

  const nextUpSong = useMemo(
    () => (
      nextTrack && snapshot.loopMode !== 'one'
        ? { title: nextTrack.title, artist: nextTrack.artist || null, coverUrl: nextTrack.coverUrl || null }
        : null
    ),
    [nextTrack, snapshot.loopMode],
  );

  useRandomVisualizerMode({
    currentSong: currentSongObj,
    enabled: visSettings.randomVisualizerModePerSong,
    visualizerMode: visSettings.visualizerMode,
    modes: visSettings.randomVisualizerModes,
    setVisualizerMode,
  });

  const canInvokeSlotCommand = useCallback((commandId: string): boolean => {
    switch (commandId) {
      case 'playback-volume':
      case 'queue':
      case 'visualizer-picker':
      case 'settings-subtitles':
      case 'sleep-timer':
      case 'playback-loop':
        return true;
      case 'locate-playing-song':
      case 'playback-like':
        return Boolean(snapshot.trackId);
      case 'playback-prev':
      case 'playback-next':
      case 'playback-shuffle':
        return snapshot.playlist.length > 1;
      default:
        return false;
    }
  }, [snapshot.playlist.length, snapshot.trackId]);

  const cancelVolumeClose = useCallback(() => {
    if (volumeCloseTimerRef.current !== null) {
      window.clearTimeout(volumeCloseTimerRef.current);
      volumeCloseTimerRef.current = null;
    }
  }, []);

  const scheduleVolumeClose = useCallback(() => {
    cancelVolumeClose();
    volumeCloseTimerRef.current = window.setTimeout(() => {
      volumeCloseTimerRef.current = null;
      if (!volumeDraggingRef.current) setVolumePopoverOpen(false);
    }, 220);
  }, [cancelVolumeClose]);

  const openVolumeAtElement = useCallback((el: Element) => {
    const anchorEl = el.closest('[role="group"]') ?? el.closest('[data-testid="capsule-quick-actions"]') ?? el;
    const rect = anchorEl.getBoundingClientRect();
    const left = Math.max(116, Math.min(window.innerWidth - 116, rect.left + rect.width / 2));
    const bottom = Math.max(72, window.innerHeight - rect.top + 8);
    cancelVolumeClose();
    setVolumeAnchor({ left, bottom });
    setVolumePopoverOpen(true);
  }, [cancelVolumeClose]);

  useEffect(() => {
    const onPointerOver = (e: PointerEvent) => {
      const target = e.target as Element | null;
      const btn = target?.closest?.('[data-capsule-action="volume"]');
      if (btn) openVolumeAtElement(btn);
    };
    const onPointerOut = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (!target?.closest?.('[data-capsule-action="volume"]')) return;
      const related = e.relatedTarget as Element | null;
      if (related?.closest?.('[data-capsule-action="volume"], [data-testid="yoyo-volume-popover"]')) return;
      scheduleVolumeClose();
    };
    const onPointerUp = (e: PointerEvent) => {
      if (!volumeDraggingRef.current) return;
      volumeDraggingRef.current = false;
      const target = e.target as Element | null;
      if (!target?.closest?.('[data-capsule-action="volume"], [data-testid="yoyo-volume-popover"]')) {
        scheduleVolumeClose();
      }
    };
    document.addEventListener('pointerover', onPointerOver);
    document.addEventListener('pointerout', onPointerOut);
    document.addEventListener('pointerup', onPointerUp);
    document.addEventListener('pointercancel', onPointerUp);
    return () => {
      cancelVolumeClose();
      document.removeEventListener('pointerover', onPointerOver);
      document.removeEventListener('pointerout', onPointerOut);
      document.removeEventListener('pointerup', onPointerUp);
      document.removeEventListener('pointercancel', onPointerUp);
    };
  }, [openVolumeAtElement, scheduleVolumeClose, cancelVolumeClose]);

  const handleToggleLike = useCallback(() => {
    if (!snapshot.trackId) return;
    const nextLiked = !snapshot.liked;
    bridge?.toggleLike();
    setStatusMessage({
      type: 'success',
      text: nextLiked ? t('status.liked', '已添加到喜欢的音乐') : t('status.unliked', '已取消喜欢'),
      channel: 'like',
    });
  }, [bridge, snapshot.liked, snapshot.trackId, t]);

  const handleCycleLoop = useCallback(() => {
    const modes: Array<'all' | 'one' | 'shuffle'> = ['all', 'one', 'shuffle'];
    const idx = modes.indexOf(snapshot.loopMode);
    const nextMode = modes[(idx + 1) % modes.length];
    bridge?.cycleLoop();
    setStatusMessage({
      type: 'success',
      text: nextMode === 'one'
        ? t('player.loopOne', '单曲循环')
        : nextMode === 'shuffle'
          ? t('queue.shuffle', '随机播放')
          : t('player.loopAll', '列表循环'),
      channel: 'play-mode',
    });
  }, [bridge, snapshot.loopMode, t]);

  const handleShuffle = useCallback(() => {
    bridge?.shuffle?.();
    setStatusMessage({
      type: 'success',
      text: t('status.queueShuffled', '播放队列已打乱'),
      channel: 'play-mode',
    });
  }, [bridge, t]);

  const handleTogglePauseAfterTrack = useCallback((enabled: boolean) => {
    if (enabled) {
      if (!snapshot.trackId) {
        setStatusMessage({ type: 'info', text: '当前没有正在播放的歌曲', channel: 'sleep-timer' });
        return;
      }
      if (sleepTimer.sleepTimerEnabled) {
        sleepTimer.handleToggleSleepTimer(false);
      }
      pauseAfterTrackIdRef.current = snapshot.trackId;
      pauseAfterSawNearEndRef.current = false;
      setPauseAfterTrack(true);
      setStatusMessage({ type: 'info', text: '已开启：播完当前曲自动暂停', channel: 'sleep-timer' });
    } else {
      setPauseAfterTrack(false);
      pauseAfterTrackIdRef.current = '';
      pauseAfterSawNearEndRef.current = false;
      setStatusMessage({ type: 'info', text: '已关闭播完当前曲暂停', channel: 'sleep-timer' });
    }
  }, [snapshot.trackId, sleepTimer]);

  const invokeSlotCommand = useCallback((commandId: string): void => {
    switch (commandId) {
      case 'playback-volume': {
        if (volumePopoverOpen) {
          bridge?.toggleMute();
        } else {
          const btn = document.querySelector('[data-capsule-action="volume"]');
          if (btn) openVolumeAtElement(btn);
          else setVolumePopoverOpen(true);
        }
        break;
      }
      case 'queue':
        setPlaylistOpen((v) => !v);
        break;
      case 'locate-playing-song':
        setPlaylistOpen(true);
        break;
      case 'visualizer-picker':
        setPaletteMode('visualizer');
        setPaletteOpen(true);
        break;
      case 'settings-subtitles':
        setVisPlaygroundSection('subtitle');
        setVisPlaygroundOpen(true);
        break;
      case 'sleep-timer':
        setPaletteMode('sleep-timer');
        setPaletteOpen(true);
        break;
      case 'playback-loop':
        handleCycleLoop();
        break;
      case 'playback-like':
        handleToggleLike();
        break;
      case 'playback-prev':
        bridge?.prev();
        break;
      case 'playback-next':
        bridge?.next();
        break;
      case 'playback-shuffle':
        handleShuffle();
        break;
      default:
        break;
    }
  }, [bridge, volumePopoverOpen, openVolumeAtElement, handleCycleLoop, handleToggleLike, handleShuffle]);

  const commandPaletteRequest = useAppViewStore((s) => s.commandPaletteRequest);
  const lastCommandPaletteSeqRef = useRef(0);
  useEffect(() => {
    if (commandPaletteRequest.seq === 0 || commandPaletteRequest.seq === lastCommandPaletteSeqRef.current) return;
    lastCommandPaletteSeqRef.current = commandPaletteRequest.seq;
    if (commandPaletteRequest.kind === 'root' || commandPaletteRequest.kind === 'filter') {
      setPaletteMode('all');
      setPaletteOpen(true);
    } else if (commandPaletteRequest.kind === 'command') {
      if (canInvokeSlotCommand(commandPaletteRequest.commandId)) {
        invokeSlotCommand(commandPaletteRequest.commandId);
      } else {
        setPaletteMode('all');
        setPaletteOpen(true);
      }
    }
  }, [commandPaletteRequest, canInvokeSlotCommand, invokeSlotCommand]);

  useEffect(() => {
    try {
      if (localStorage.getItem('player_capsule_island') === null) {
        usePlayerChromeSettingsStore.setState({
          playerCapsuleIsland: ['volume', 'like', 'shuffle', 'subtitles', 'queue', 'lyric-style'],
        });
      }
    } catch {}
  }, []);

  const foliaLoopMode: 'off' | 'all' | 'one' = snapshot.loopMode === 'one' ? 'one' : 'all';

  const themeSourceModel = useMemo(
    () => buildThemeSourceModel({
      bgMode,
      aiTheme: effectiveAiDualTheme,
      legacyTheme: null,
      customTheme: customDualTheme,
      isDaylight,
      defaultTheme: DEFAULT_THEME,
      daylightTheme: DAYLIGHT_THEME,
      currentSongHasLocalAiTheme: Boolean(songAiDualTheme),
    }),
    [bgMode, effectiveAiDualTheme, customDualTheme, isDaylight, songAiDualTheme],
  );

  const handleToggleDaylight = useCallback(() => {
    setIsDaylight((prev) => {
      const next = !prev;
      writeJson(DAYLIGHT_KEY, next);
      return next;
    });
  }, []);

  const handleBgModeChange = useCallback((mode: ThemeMode) => {
    setBgMode(mode);
    writeJson(BG_MODE_KEY, mode);
  }, []);

  const handleSaveCustomTheme = useCallback((dual: DualTheme) => {
    setCustomDualTheme(dual);
    writeJson(CUSTOM_THEME_KEY, dual);
    setBgMode('custom');
    writeJson(BG_MODE_KEY, 'custom');
  }, []);

  const handleSaveAiTheme = useCallback((dual: DualTheme) => {
    setSongAiDualTheme(dual);
    if (snapshot.trackId) {
      saveCachedSongAiTheme(snapshot.trackId, dual);
    }
    setBgMode('ai');
    writeJson(BG_MODE_KEY, 'ai');
  }, [snapshot.trackId]);

  const handleSaveAiConfig = useCallback((cfg: AiThemeConfig) => {
    setAiConfig(cfg);
    saveAiThemeConfig(cfg);
  }, []);

  const handleGenerateAITheme = useCallback(async (overrideConfig?: AiThemeConfig) => {
    const cfg = overrideConfig ?? aiConfig;
    if (!isAiThemeConfigured(cfg)) {
      setAiSettingsOpen(true);
      setStatusMessage({ type: 'info', text: '请先配置 AI 模型接口与 API Key' });
      return;
    }
    const targetTrackId = snapshot.trackId;
    if (!targetTrackId) {
      setStatusMessage({ type: 'info', text: '请先选择一首歌曲' });
      return;
    }
    const lyricsLines = (snapshot.lyrics || [])
      .map((line) => (typeof line?.text === 'string' ? line.text.trim() : ''))
      .filter(Boolean);
    const lyricsText = lyricsLines.join('\n').slice(0, 2000);
    const isPureMusic = lyricsText.length === 0;

    const seq = ++aiGenSeqRef.current;
    setIsGeneratingTheme(true);
    setStatusMessage({ type: 'info', text: '正在调用 AI 生成主题配色…' });
    try {
      const dual = await requestAiTheme(cfg, {
        lyricsText,
        songTitle: snapshot.title || '',
        isPureMusic,
      });
      if (aiGenSeqRef.current !== seq) return;
      saveCachedSongAiTheme(targetTrackId, dual);
      if (bridge?.getSnapshot().trackId === targetTrackId) {
        setSongAiDualTheme(dual);
        handleBgModeChange('ai');
      }
      const themeName = isDaylight ? dual.light.name : dual.dark.name;
      setStatusMessage({ type: 'success', text: `AI 主题已生成：${themeName}` });
    } catch (err) {
      if (aiGenSeqRef.current !== seq) return;
      const msg = err instanceof Error ? err.message : String(err);
      setStatusMessage({ type: 'error', text: `AI 主题生成失败：${msg}` });
    } finally {
      if (aiGenSeqRef.current === seq) {
        setIsGeneratingTheme(false);
      }
    }
  }, [aiConfig, bridge, snapshot.trackId, snapshot.lyrics, snapshot.title, isDaylight, handleBgModeChange]);

  const handleLyricOffsetChange = useCallback((ms: number) => {
    setLyricOffsetMs(ms);
    writeJson(LYRIC_OFFSET_KEY, ms);
  }, []);

  // Reset offset and notify when AI auto-align finishes
  useEffect(() => {
    const cur = Boolean(snapshot.aligning);
    if (prevAligningRef.current && !cur) {
      handleLyricOffsetChange(0);
      showLyricNotice('歌词自动对齐完成');
    }
    prevAligningRef.current = cur;
  }, [snapshot.aligning, handleLyricOffsetChange, showLyricNotice]);

  const handleAutoAlignLyrics = useCallback(async () => {
    const res = await bridge?.alignLyrics?.();
    if (!res) {
      showLyricNotice('当前不支持自动对齐');
      return;
    }
    if (res.status === 'cancelled') {
      showLyricNotice('已发送取消对齐请求');
    } else if (res.status === 'started') {
      showLyricNotice(res.device_mode === 'cpu' ? '开始 CPU 错峰对齐歌词...' : '开始 AI 歌词自动对齐...');
    } else if (res.error === 'empty') {
      showLyricNotice('请先匹配或导入歌词后再自动对齐');
    } else if (res.error === 'no_track') {
      showLyricNotice('当前没有正在播放的歌曲');
    } else if (res.error) {
      showLyricNotice(`自动对齐失败：${res.error}`);
    }
  }, [bridge, showLyricNotice]);

  const panelTabs: DockTab<'cover' | 'controls'>[] = useMemo(() => [
    { id: 'cover', label: t('ui.song', '歌曲'), icon: Disc },
    { id: 'controls', label: t('ui.controls', '控制'), icon: SlidersHorizontal },
  ], [t]);

  const kitContextValue = useMemo(() => ({ isDaylight, theme: activeTheme }), [isDaylight, activeTheme]);

  const floatingPillStyle: React.CSSProperties = {
    backgroundColor: 'var(--pn-glass)',
    color: 'var(--text-primary)',
    boxShadow: 'inset 0 0 0 1px var(--pn-glass-line), var(--pn-glass-shadow)',
  };

  return (
    <SettingsKitThemeContext.Provider value={kitContextValue}>
      <div
        className="relative h-screen w-screen overflow-hidden select-none"
        style={{
          ...appStyle,
          '--st-t1': 'var(--text-primary)',
        } as React.CSSProperties}
      >
        {/* 19-style Folia Visualizer & 5-style Shader Background */}
        <div className="absolute inset-0">
          <VisualizerRenderer
            mode={visSettings.visualizerMode}
            animateStyleSwitch={true}
            lines={displayedLines}
            currentLineIndex={currentLineIndex}
            currentTime={lyricTimeMv}
            duration={snapshot.duration}
            paused={snapshot.paused}
            songTitle={snapshot.title}
            songArtist={snapshot.artist}
            songAlbum="YoYo RVC Studio"
            coverUrl={snapshot.coverUrl || '/covers/studio.webp'}
            theme={activeTheme}
            seed={snapshot.trackId || 'yoyo-default'}
            isDaylight={isDaylight}
            audioPower={audioEnergyMv}
            audioBands={audioBands}
            visualizerOpacity={visSettings.visualizerOpacity}
            background={backgroundConfig}
            visualizerTunings={visualizerTunings}
            lyricsFontScale={typography.fontScale}
            subtitleContentMode={lyricPrefs.subtitleContentMode}
            subtitleOverlayLayout={lyricPrefs.subtitleOverlayLayout}
            subtitleOverlayOpacity={lyricPrefs.subtitleOverlayOpacity}
            subtitleOverlayBackground={lyricPrefs.subtitleOverlayBackground}
            subtitleUpcomingLyricsBlur={lyricPrefs.subtitleUpcomingLyricsBlur}
            showSubtitleTranslation={lyricPrefs.showSubtitleTranslation}
            hideTranslationSubtitle={lyricPrefs.hideTranslationSubtitle}
            showHarmonySubtitle={lyricPrefs.showHarmonySubtitle}
            harmonySubtitleBackground={lyricPrefs.harmonySubtitleBackground}
            subtitleFontScale={typography.subtitleFontScale}
            onLyricLineSeek={(sec) => bridge?.seek(Math.max(0, sec - lyricOffsetMs / 1000))}
          />
        </div>

        {/* Auto-hiding Minimal Top Bar (Back to Studio, RVC Stems, Quick Tools) */}
        <div
          className="fixed inset-x-0 top-0 z-[55] flex items-center justify-between px-4 py-3 transition-opacity duration-300 md:px-7"
          style={{
            opacity: chromeHidden ? 0 : (topHover || panelOpen || playlistOpen ? 1 : (isDaylight ? 0.65 : 0.42)),
            pointerEvents: chromeHidden ? 'none' : undefined,
          }}
          onMouseEnter={() => setTopHover(true)}
          onMouseLeave={() => setTopHover(false)}
        >
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => bridge?.close()}
              title={t('ui.backToHome', '返回工作台')}
              aria-label={t('ui.backToHome', '返回工作台')}
              className="grid h-9 w-9 place-items-center rounded-full backdrop-blur-xl transition-colors"
              style={floatingPillStyle}
            >
              <ArrowLeft size={15} />
            </button>

            {snapshot.stems.length > 0 && (
              <div
                className="flex items-center gap-1 rounded-full p-1 backdrop-blur-xl"
                style={{
                  backgroundColor: 'var(--pn-glass)',
                  boxShadow: 'inset 0 0 0 1px var(--pn-glass-line), var(--pn-glass-shadow)',
                }}
              >
                {snapshot.stems.map((stem) => {
                  const active = snapshot.stemMode === stem.id;
                  const StemIcon = stem.id === 'vocals' ? Mic : stem.id === 'inst' ? Music : Disc;
                  return (
                    <button
                      key={stem.id}
                      type="button"
                      onClick={() => bridge?.setStem(stem.id)}
                      title={stem.label}
                      aria-label={stem.label}
                      className="grid h-7 w-7 place-items-center rounded-full transition-colors"
                      style={{
                        backgroundColor: active ? 'var(--st-accent)' : 'transparent',
                        color: active ? 'var(--st-on-accent)' : 'var(--st-t2)',
                      }}
                    >
                      <StemIcon size={14} />
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {(sleepTimer.sleepTimerEnabled || pauseAfterTrack) && (
              <button
                type="button"
                data-testid="yoyo-sleep-timer-pill"
                onClick={() => {
                  setPaletteMode('sleep-timer');
                  setPaletteOpen(true);
                }}
                className="rounded-full px-2.5 py-1.5 text-[11px] tabular-nums backdrop-blur-xl"
                style={floatingPillStyle}
                title="点击打开睡眠定时设置"
              >
                {pauseAfterTrack
                  ? '播完暂停'
                  : sleepRemainingSec !== null
                    ? (() => {
                        const h = Math.floor(sleepRemainingSec / 3600);
                        const m = Math.floor((sleepRemainingSec % 3600) / 60);
                        const s = sleepRemainingSec % 60;
                        return h > 0
                          ? `定时 ${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
                          : `定时 ${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
                      })()
                    : '定时中'}
              </button>
            )}
            <button
              type="button"
              onClick={() => setLyricMatchOpen(true)}
              title="匹配在线歌词 (网易云 / QQ / 酷狗 / AMLL)"
              aria-label="匹配歌词"
              className="grid h-9 w-9 place-items-center rounded-full backdrop-blur-xl transition-colors"
              style={floatingPillStyle}
            >
              <FileText size={15} />
            </button>
            <button
              type="button"
              data-testid="yoyo-lyrics-timeline-btn"
              onClick={() => setLyricsTimelineOpen((v) => !v)}
              title="全文歌词时间轴 (L)"
              aria-label="全文歌词时间轴"
              className="grid h-9 w-9 place-items-center rounded-full backdrop-blur-xl transition-colors"
              style={floatingPillStyle}
            >
              <AlignJustify size={15} />
            </button>
            <button
              type="button"
              onClick={() => {
                setPaletteMode('all');
                setPaletteOpen(true);
              }}
              title="命令面板 (Ctrl+K)"
              className="grid h-9 w-9 place-items-center rounded-full backdrop-blur-xl transition-colors"
              style={floatingPillStyle}
            >
              <Command size={15} />
            </button>
            <button
              type="button"
              onClick={() => {
                setVisPlaygroundSection('visualizer');
                setVisPlaygroundOpen(true);
              }}
              title="视觉与排版工坊 (VisPlayground)"
              className="grid h-9 w-9 place-items-center rounded-full backdrop-blur-xl transition-colors"
              style={floatingPillStyle}
            >
              <Sparkles size={15} />
            </button>
            <button
              type="button"
              onClick={() => setThemeParkOpen(true)}
              title="主题公园 (ThemePark)"
              className="grid h-9 w-9 place-items-center rounded-full backdrop-blur-xl transition-colors"
              style={floatingPillStyle}
            >
              <Palette size={15} />
            </button>
            <button
              type="button"
              onClick={handleToggleDaylight}
              title={isDaylight ? '切换到暗色' : '切换到日光'}
              className="grid h-9 w-9 place-items-center rounded-full backdrop-blur-xl transition-colors"
              style={floatingPillStyle}
            >
              {isDaylight ? <Moon size={15} /> : <Sun size={15} />}
            </button>
          </div>
        </div>

        {/* Empty library state */}
        {!snapshot.trackId && snapshot.playlist.length === 0 && (
          <div className="pointer-events-none fixed inset-0 z-[45] flex items-center justify-center p-6">
            <div
              data-testid="yoyo-empty-state"
              className="pointer-events-auto flex max-w-sm flex-col items-center gap-3 rounded-2xl px-7 py-6 text-center backdrop-blur-xl"
              style={{
                backgroundColor: 'var(--pn-glass)',
                color: 'var(--text-primary)',
                boxShadow: 'inset 0 0 0 1px var(--pn-glass-line), var(--pn-glass-shadow)',
              }}
            >
              <div
                className="grid h-12 w-12 place-items-center rounded-full"
                style={{ backgroundColor: 'var(--st-fill2)' }}
              >
                <Disc size={22} />
              </div>
              <div className="space-y-1">
                <div className="text-base font-semibold">还没有翻唱作品</div>
                <div className="text-xs leading-relaxed text-[color:var(--st-t2)]">
                  先在工作台生成一首翻唱作品，即可在这里沉浸式听歌
                </div>
              </div>
              <button
                type="button"
                onClick={() => bridge?.close()}
                className="mt-1 rounded-full px-4 py-1.5 text-xs font-medium transition-opacity hover:opacity-90"
                style={{
                  backgroundColor: 'var(--st-accent)',
                  color: 'var(--st-on-accent)',
                }}
              >
                返回工作台
              </button>
            </div>
          </div>
        )}

        <TrackEndCountdownHost
          enabled={Boolean(snapshot.trackId && nextUpSong && !snapshot.paused)}
          duration={snapshot.duration}
        />

        {/* Genuine Folia NowPlayingToast */}
        {Boolean(snapshot.trackId) && !playlistOpen && !chromeHidden && (
          <NowPlayingToast
            song={{
              title: snapshot.title,
              artist: snapshot.artist || null,
              coverUrl: snapshot.coverUrl || null,
            }}
            trackKey={snapshot.trackId || 'empty'}
            nextUp={nextUpSong}
            isNextUp={Boolean(isTrackEndCountdownActive && nextUpSong)}
            isDaylight={isDaylight}
            theme={activeTheme}
            mode="auto"
            onActivate={() => {
              setPanelTab('cover');
              setPanelOpen(true);
            }}
          />
        )}

        {/* Genuine Folia FloatingPlayerControls */}
        <FloatingPlayerControls
          currentSong={currentSongObj}
          playerState={snapshot.paused ? PlayerState.PAUSED : PlayerState.PLAYING}
          currentTime={mediaTimeMv}
          lyricCurrentTime={lyricTimeMv}
          duration={snapshot.duration}
          loopMode={foliaLoopMode}
          currentView="player"
          audioSrc={snapshot.trackId ? 'yoyo://audio' : null}
          canTogglePlay={Boolean(snapshot.trackId)}
          lyrics={lyricData}
          onSeek={(sec) => bridge?.seek(sec)}
          onTogglePlay={() => bridge?.togglePlay()}
          onToggleLoop={handleCycleLoop}
          onNavigateToPlayer={() => setPanelOpen(true)}
          primaryColor="var(--text-primary)"
          secondaryColor="var(--text-secondary)"
          theme={activeTheme}
          isDaylight={isDaylight}
          trackNavigation={{
            currentTrackKey: snapshot.trackId || 'empty',
            canPrev: snapshot.playlist.length > 1,
            canNext: snapshot.playlist.length > 1,
            onPrev: () => bridge?.prev(),
            onNext: () => bridge?.next(),
            prevTitle: prevTrack?.title ?? null,
            nextTitle: nextTrack?.title ?? null,
            prevLabel: t('options.playerControlSlotAction_prev', '上一首'),
            nextLabel: t('options.playerControlSlotAction_next', '下一首'),
          }}
          slotPrimary={playerControlSlotPrimary}
          slotSecondary={playerControlSlotSecondary}
          slotContext={{
            onShuffle: handleShuffle,
            canShuffle: snapshot.playlist.length > 1,
            onLike: handleToggleLike,
            isLiked: snapshot.liked,
            likeDisabled: !snapshot.trackId,
            invokeCommandById: invokeSlotCommand,
            canInvokeCommandById: canInvokeSlotCommand,
          }}
          onCommitBottomBarOffset={() => {}}
          card={{
            song: {
              title: snapshot.title,
              artist: snapshot.artist || null,
              coverUrl: snapshot.coverUrl || null,
            },
            trackKey: snapshot.trackId || 'empty',
            nextUp: nextUpSong,
            isNextUp: Boolean(isTrackEndCountdownActive && nextUpSong),
            mode: 'auto',
            timeoutSec: 5,
            onActivate: () => {
              setPanelTab('cover');
              setPanelOpen(true);
            },
          }}
        />

        {/* Click-outside backdrop to close PanelShell or Playlist */}
        {(panelOpen || playlistOpen) && (
          <div
            aria-hidden="true"
            data-testid="yoyo-panel-backdrop"
            className="fixed inset-0 z-[58]"
            onClick={() => {
              setPanelOpen(false);
              setPlaylistOpen(false);
            }}
          />
        )}

        {/* Symmetrical bottom-left Playlist Toggle & Floating Panel */}
        <motion.div
          style={{ bottom: bottomBarBottomPx }}
          className="pointer-events-none fixed left-0 z-[60] flex flex-col items-start pl-4 md:pl-8"
          onClick={(e) => e.stopPropagation()}
        >
          <AnimatePresence>
            {playlistOpen && (
              <motion.div
                data-testid="yoyo-playlist-surface"
                initial={{ opacity: 0, scale: 0.92 }}
                animate={{ opacity: 1, scale: 1, transition: kitTransition('unfold', reduced) }}
                exit={{ opacity: 0, scale: 0.92, transition: kitTransition('move', reduced) }}
                className="st-window @container pointer-events-auto flex w-[360px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-[20px] bg-[var(--pn-glass)] text-[color:var(--st-t1)] shadow-[var(--pn-shadow)] backdrop-blur-[40px] backdrop-saturate-[1.3]"
                style={{
                  ...panelTokens(isDaylight, activeTheme, reduced),
                  marginBottom: 60,
                  padding: 12,
                  height: rightPanelHeight ? `${rightPanelHeight}px` : 'min(572px, calc(100dvh - 148px))',
                  maxHeight: 'calc(100dvh - 148px)',
                  transformOrigin: '24px calc(100% + 36px)',
                } as React.CSSProperties}
              >
                <div className="flex h-full min-h-0 flex-col select-none">
                  <div className="flex h-9 shrink-0 items-center gap-1 pb-1 pl-1">
                    <span className="min-w-0 flex-1 truncate text-[13px] font-semibold leading-5 text-[color:var(--st-t2)]">
                      {t('queue.title', '播放列表')}
                      <span className="ml-1.5 font-normal text-[color:var(--st-t3)]">{snapshot.playlist.length}</span>
                    </span>
                    <button
                      type="button"
                      disabled={snapshot.playlist.length <= 1}
                      onClick={handleShuffle}
                      title={t('queue.shuffle', '随机播放')}
                      aria-label={t('queue.shuffle', '随机播放')}
                      className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-[color:var(--st-t2)] transition-colors hover:bg-[var(--st-fill)] hover:text-[color:var(--st-t1)] disabled:opacity-40"
                    >
                      <Shuffle size={15} />
                    </button>
                  </div>
                  <div className="my-1 h-px shrink-0 bg-[var(--st-line)]" />
                  <div className="st-scroll min-h-0 flex-1 space-y-0.5 overflow-y-auto overscroll-contain pr-0.5">
                    {snapshot.playlist.length === 0 ? (
                      <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-[color:var(--st-t3)]">
                        <ListMusic size={28} className="opacity-40" />
                        <span>{t('queue.empty', '暂无歌曲')}</span>
                      </div>
                    ) : (
                      snapshot.playlist.map((track) => {
                        const isCurrent = track.id === snapshot.trackId;
                        return (
                          <button
                            key={track.id}
                            type="button"
                            onClick={() => bridge?.selectTrack(track.id)}
                            className={`flex h-12 w-full items-center gap-2.5 rounded-xl px-2 text-left transition-colors ${
                              isCurrent ? 'bg-[var(--st-fill2)]' : 'hover:bg-[var(--st-fill)]'
                            }`}
                          >
                            <img
                              src={track.coverUrl || '/covers/studio.webp'}
                              alt=""
                              className="h-9 w-9 shrink-0 rounded-lg object-cover"
                            />
                            <div className="min-w-0 flex-1">
                              <div
                                className={`truncate text-[13px] leading-snug ${isCurrent ? 'font-semibold' : ''}`}
                                style={isCurrent ? { color: 'var(--st-accent)' } : undefined}
                              >
                                {track.title}
                              </div>
                              <div className="truncate text-[11px] text-[color:var(--st-t2)]">
                                {track.artist || 'YoYo RVC Studio'}
                              </div>
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>

        <AnimatePresence>
          {!chromeHidden && !paletteOpen && (
            <motion.div
              initial={{ opacity: 0, x: -20, y: 12, scale: 0.92 }}
              animate={{ opacity: 1, x: 0, y: 0, scale: 1 }}
              exit={{ opacity: 0, x: -20, y: 12, scale: 0.92 }}
              transition={{ duration: 0.24, ease: 'easeOut' }}
              style={{ bottom: bottomBarBottomPx }}
              className="pointer-events-auto fixed left-0 z-[62] pl-4 md:pl-8 group w-20 flex justify-start"
              onMouseEnter={() => { if (!playlistOpen) setLeftGuideVisible(true); }}
              onMouseLeave={() => setLeftGuideVisible(false)}
            >
              <div className="relative w-12 h-12 transition-all duration-300 transform hover:scale-105">
                <div
                  style={{ width: '96px', transition: 'opacity 200ms ease-out' }}
                  className={`absolute left-0 top-0 h-12 rounded-full border pointer-events-none z-0 ${
                    !playlistOpen && (leftGuideVisible || leftDragging) ? 'opacity-100' : 'opacity-0'
                  } ${isDaylight ? 'border-black/10 bg-black/5' : 'border-white/10 bg-white/5'}`}
                >
                  <motion.div
                    className="absolute right-3.5 top-[17px] w-3.5 h-3.5 pointer-events-none flex items-center justify-center"
                    animate={!playlistOpen && leftGuideVisible ? { x: [0, 4, 0], opacity: [0.45, 0.85, 0.45] } : { x: 0, opacity: 0.45 }}
                    transition={!playlistOpen && leftGuideVisible ? { duration: 1.5, repeat: Infinity, ease: 'easeInOut' } : undefined}
                  >
                    <div
                      ref={leftTrackIconRef}
                      style={{ color: isDaylight ? '#000000' : '#ffffff' }}
                      className="w-full h-full flex items-center justify-center"
                    >
                      <Command size={14} />
                    </div>
                  </motion.div>
                  <div
                    ref={leftTrackFillRef}
                    style={{ width: '48px' }}
                    className={`absolute left-0 top-0 bottom-0 rounded-full pointer-events-none ${
                      isDaylight ? 'bg-black/10' : 'bg-white/10'
                    }`}
                  />
                </div>

                <button
                  ref={leftBtnRef}
                  type="button"
                  data-testid="yoyo-playlist-toggle"
                  aria-label={playlistOpen ? '关闭播放列表' : '播放列表'}
                  title="播放列表 (Ctrl+P)"
                  style={{ touchAction: !playlistOpen ? 'none' : undefined }}
                  onPointerDown={(event) => {
                    if (playlistOpen) return;
                    leftSlideRef.current = { startX: event.clientX, startY: event.clientY, triggered: false };
                    leftSuppressClickRef.current = false;
                    setLeftGuideVisible(false);
                    setLeftDragging(true);
                    const btn = leftBtnRef.current;
                    if (btn) {
                      btn.style.transition = 'none';
                      btn.style.transform = 'translateX(0px)';
                      btn.style.filter = 'brightness(1)';
                      btn.style.boxShadow = '0 18px 42px rgba(0, 0, 0, 0.24)';
                    }
                    event.currentTarget.setPointerCapture?.(event.pointerId);
                  }}
                  onPointerMove={(event) => {
                    const gesture = leftSlideRef.current;
                    if (playlistOpen || !gesture || gesture.triggered) return;
                    const deltaX = event.clientX - gesture.startX;
                    const deltaY = event.clientY - gesture.startY;
                    const dragX = Math.max(0, Math.min(PANEL_SLIDE_CLAMP_PX, deltaX));
                    const progress = Math.min(1, dragX / PANEL_SLIDE_TRIGGER_PX);
                    const btn = leftBtnRef.current;
                    if (btn) {
                      btn.style.transition = 'none';
                      btn.style.transform = `translateX(${dragX}px)`;
                      btn.style.filter = `brightness(${1 + progress * 0.18})`;
                      btn.style.boxShadow = progress >= 1
                        ? `0 0 16px ${activeTheme.accentColor}66, 0 18px 42px rgba(0, 0, 0, ${0.24 + progress * 0.16})`
                        : `0 18px 42px rgba(0, 0, 0, ${0.24 + progress * 0.16})`;
                      btn.style.backgroundColor = progress >= 1 ? activeTheme.accentColor : '';
                      btn.style.color = progress >= 1 ? '#ffffff' : '';
                      const icon = btn.querySelector('svg');
                      if (icon) {
                        icon.style.transition = 'none';
                        icon.style.transform = `rotate(${progress * 180}deg)`;
                        icon.style.scale = String(1 - progress * 0.1);
                      }
                    }
                    const fill = leftTrackFillRef.current;
                    if (fill) {
                      fill.style.transition = 'none';
                      fill.style.width = `${PANEL_SLIDE_TRACK_BASE_PX + dragX}px`;
                      fill.style.backgroundColor = progress >= 1 ? activeTheme.accentColor : '';
                      fill.style.opacity = progress >= 1 ? '0.35' : '';
                    }
                    const iconBox = leftTrackIconRef.current;
                    if (iconBox) {
                      iconBox.style.transition = 'none';
                      iconBox.style.opacity = String(0.35 + progress * 0.65);
                      iconBox.style.transform = `scale(${1 + progress * 0.15}) rotate(${progress * 45}deg)`;
                      iconBox.style.color = progress >= 1 ? activeTheme.accentColor : '';
                    }
                    if (deltaX >= PANEL_SLIDE_TRIGGER_PX && Math.abs(deltaX) > Math.abs(deltaY) * 1.2) {
                      gesture.triggered = true;
                      leftSuppressClickRef.current = true;
                      event.preventDefault();
                      leftSlideRef.current = null;
                      setLeftDragging(false);
                      setPaletteMode('all');
                      setPaletteOpen(true);
                    }
                  }}
                  onPointerUp={() => {
                    leftSlideRef.current = null;
                    setLeftDragging(false);
                    const btn = leftBtnRef.current;
                    if (btn) {
                      btn.style.transition = 'transform 160ms ease-out, filter 160ms ease-out, box-shadow 160ms ease-out, background-color 160ms ease-out, color 160ms ease-out';
                      btn.style.transform = '';
                      btn.style.filter = '';
                      btn.style.boxShadow = '';
                      btn.style.backgroundColor = '';
                      btn.style.color = '';
                      const icon = btn.querySelector('svg');
                      if (icon) {
                        icon.style.transition = 'transform 160ms ease-out, scale 160ms ease-out';
                        icon.style.transform = '';
                        icon.style.scale = '';
                      }
                    }
                    const fill = leftTrackFillRef.current;
                    if (fill) {
                      fill.style.transition = 'width 160ms ease-out, background-color 160ms ease-out, opacity 160ms ease-out';
                      fill.style.width = `${PANEL_SLIDE_TRACK_BASE_PX}px`;
                      fill.style.backgroundColor = '';
                      fill.style.opacity = '';
                    }
                    const iconBox = leftTrackIconRef.current;
                    if (iconBox) {
                      iconBox.style.transition = 'opacity 150ms ease-out, transform 150ms ease-out, color 150ms ease-out';
                      iconBox.style.opacity = '0.35';
                      iconBox.style.transform = 'scale(1) rotate(0deg)';
                      iconBox.style.color = '';
                    }
                  }}
                  onPointerCancel={() => {
                    leftSlideRef.current = null;
                    setLeftDragging(false);
                    const btn = leftBtnRef.current;
                    if (btn) {
                      btn.style.transition = 'transform 160ms ease-out, filter 160ms ease-out, box-shadow 160ms ease-out, background-color 160ms ease-out, color 160ms ease-out';
                      btn.style.transform = '';
                      btn.style.filter = '';
                      btn.style.boxShadow = '';
                      btn.style.backgroundColor = '';
                      btn.style.color = '';
                      const icon = btn.querySelector('svg');
                      if (icon) {
                        icon.style.transition = 'transform 160ms ease-out, scale 160ms ease-out';
                        icon.style.transform = '';
                        icon.style.scale = '';
                      }
                    }
                    const fill = leftTrackFillRef.current;
                    if (fill) {
                      fill.style.transition = 'width 160ms ease-out, background-color 160ms ease-out, opacity 160ms ease-out';
                      fill.style.width = `${PANEL_SLIDE_TRACK_BASE_PX}px`;
                      fill.style.backgroundColor = '';
                      fill.style.opacity = '';
                    }
                    const iconBox = leftTrackIconRef.current;
                    if (iconBox) {
                      iconBox.style.transition = 'opacity 150ms ease-out, transform 150ms ease-out, color 150ms ease-out';
                      iconBox.style.opacity = '0.35';
                      iconBox.style.transform = 'scale(1) rotate(0deg)';
                      iconBox.style.color = '';
                    }
                  }}
                  onClick={(event) => {
                    if (leftSuppressClickRef.current) {
                      leftSuppressClickRef.current = false;
                      event.preventDefault();
                      event.stopPropagation();
                      return;
                    }
                    setPlaylistOpen((v) => !v);
                  }}
                  className={`w-12 h-12 rounded-full flex items-center justify-center transition-all duration-300 transform border-none cursor-pointer absolute left-0 top-0 z-10 ${
                    playlistOpen
                      ? 'bg-white text-black shadow-lg'
                      : `shadow-lg backdrop-blur-md ${isDaylight ? 'bg-white/70 text-zinc-900' : 'bg-black/40 text-white'}`
                  }`}
                >
                  {playlistOpen ? <X size={20} /> : <ListMusic size={20} />}
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Genuine Folia Unified Floating Panel (PanelShell + ControlsTab + LyricTimelineOffsetControl) */}
        <PanelShell
          isOpen={panelOpen}
          hasHandle={true}
          isCover={panelTab === 'cover'}
          tabKey={panelTab}
          theme={activeTheme}
          isDaylight={isDaylight}
          header={(
            <SongHeader
              isBig={panelTab === 'cover'}
              currentSong={currentSongObj}
              coverUrl={snapshot.coverUrl || null}
              like={{
                isLiked: snapshot.liked,
                onLike: handleToggleLike,
                disabled: !snapshot.trackId,
              }}
              onShowCover={() => setPanelTab('cover')}
            >
              <div className="mt-1 space-y-1">
                <div className="truncate text-base font-semibold leading-snug text-[color:var(--st-t1)]">
                  {snapshot.title}
                </div>
                <div className="truncate text-xs text-[color:var(--st-t2)]">
                  {snapshot.artist || 'YoYo RVC Studio'}
                </div>
              </div>
              <SongActions
                like={{
                  isLiked: snapshot.liked,
                  onLike: handleToggleLike,
                  disabled: !snapshot.trackId,
                }}
                onLocatePlayingSong={() => {
                  setPanelOpen(false);
                  setPlaylistOpen(true);
                }}
                onNavigateHome={() => bridge?.close()}
                onOpenSettings={() => {
                  setVisPlaygroundSection('visualizer');
                  setVisPlaygroundOpen(true);
                }}
              />
              {panelTab === 'cover' && (
                <div className="mt-3 space-y-2 border-t border-[var(--st-line)] pt-2">
                  <div className="flex items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <LyricTimelineOffsetControl
                        offsetMs={lyricOffsetMs}
                        onOffsetChange={handleLyricOffsetChange}
                      />
                    </div>
                    <button
                      type="button"
                      data-testid="yoyo-auto-align-btn"
                      disabled={!snapshot.trackId || Boolean(snapshot.alignBusyOther)}
                      onClick={() => void handleAutoAlignLyrics()}
                      className="shrink-0 whitespace-nowrap rounded-lg bg-[var(--st-fill)] px-2.5 py-1.5 text-[11px] font-medium text-[color:var(--st-t1)] hover:bg-[var(--st-fill2)] disabled:opacity-50"
                      title={snapshot.aligning ? '点击取消对齐' : 'AI 自动对齐歌词时间轴'}
                    >
                      {snapshot.aligning ? '对齐中…' : '自动对齐'}
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => setLyricMatchOpen(true)}
                      className="flex items-center justify-center gap-1.5 rounded-lg bg-[var(--st-fill)] px-2.5 py-1.5 text-[11px] font-medium text-[color:var(--st-t1)] hover:bg-[var(--st-fill2)]"
                    >
                      <Search size={12} />
                      <span>匹配歌词</span>
                    </button>
                    <button
                      type="button"
                      disabled={isAutoMatching || !snapshot.title}
                      onClick={() => void handleAutoMatchLyrics()}
                      className="flex items-center justify-center gap-1.5 rounded-lg bg-[var(--st-fill)] px-2.5 py-1.5 text-[11px] font-medium text-[color:var(--st-t1)] hover:bg-[var(--st-fill2)] disabled:opacity-50"
                    >
                      <Wand2 size={12} />
                      <span>{isAutoMatching ? '匹配中...' : '自动匹配'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setLyricFileOpen(true)}
                      className="flex items-center justify-center gap-1.5 rounded-lg bg-[var(--st-fill)] px-2.5 py-1.5 text-[11px] font-medium text-[color:var(--st-t1)] hover:bg-[var(--st-fill2)]"
                    >
                      <FolderOpen size={12} />
                      <span>导入/导出</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setLyricFilterOpen(true)}
                      className="flex items-center justify-center gap-1.5 rounded-lg bg-[var(--st-fill)] px-2.5 py-1.5 text-[11px] font-medium text-[color:var(--st-t1)] hover:bg-[var(--st-fill2)]"
                    >
                      <Filter size={12} />
                      <span>歌词过滤</span>
                    </button>
                  </div>
                </div>
              )}
            </SongHeader>
          )}
          dock={<TabDock tabs={panelTabs} currentTab={panelTab} onTabChange={setPanelTab} />}
          handle={(
            <PanelHandle
              isOpen={panelOpen}
              onToggle={() => setPanelOpen((v) => !v)}
              theme={activeTheme}
              isDaylight={isDaylight}
              showOpenPanelCloseButton={true}
              isPanelGuideHotspotActive={false}
              hideToggleButton={chromeHidden}
              onOpenCommandPalette={() => {
                setPaletteMode('all');
                setPaletteOpen(true);
              }}
              isCommandPaletteOpen={paletteOpen}
            />
          )}
        >
          {panelTab === 'controls' && (
            <YoyoControlsTab
              loopMode={foliaLoopMode}
              onToggleLoop={handleCycleLoop}
              onGenerateAITheme={() => void handleGenerateAITheme()}
              isGeneratingTheme={isGeneratingTheme}
              canGenerateAITheme={Boolean(snapshot.trackId)}
              onOpenAiSettings={() => setAiSettingsOpen(true)}
              aiModelLabel={aiConfig.model.trim() || undefined}
              theme={activeTheme}
              onThemeChange={() => {}}
              onBgModeChange={handleBgModeChange}
              hasCustomTheme={Boolean(customDualTheme)}
              themeSourceModel={themeSourceModel}
              defaultTheme={DEFAULT_THEME}
              daylightTheme={DAYLIGHT_THEME}
              visualizerMode={visSettings.visualizerMode}
              onVisualizerModeChange={setVisualizerMode}
              useCoverColorBg={useCoverColorBg}
              onToggleCoverColorBg={setUseCoverColorBg}
              transparentPlayerBackground={transparentBg}
              onToggleTransparentPlayerBackground={setTransparentBg}
              isDaylight={isDaylight}
              onToggleDaylight={handleToggleDaylight}
              volume={snapshot.volume}
              isMuted={snapshot.muted}
              onVolumePreview={(v) => bridge?.setVolume(v)}
              onVolumeChange={(v) => bridge?.setVolume(v)}
              onToggleMute={() => bridge?.toggleMute()}
              loopToggleDisabled={!snapshot.trackId}
              onClosePanel={() => setPanelOpen(false)}
            />
          )}
        </PanelShell>

        {/* Genuine Folia VisPlayground (19 Styles + 5 Backgrounds + FontPicker + Subtitles) */}
        {visPlaygroundOpen && (
          <VisPlayground
            theme={activeTheme}
            isDaylight={isDaylight}
            visualizerMode={visSettings.visualizerMode}
            initialEditSection={visPlaygroundSection}
            visualizerOpacity={visSettings.visualizerOpacity}
            backgroundConfig={tuningDrafts.backgroundConfig}
            backgroundActions={tuningDrafts.backgroundActions}
            hideTranslationSubtitle={lyricPrefs.hideTranslationSubtitle}
            showSubtitleTranslation={lyricPrefs.showSubtitleTranslation}
            subtitleContentMode={lyricPrefs.subtitleContentMode}
            subtitleOverlayLayout={lyricPrefs.subtitleOverlayLayout}
            subtitleOverlayOpacity={lyricPrefs.subtitleOverlayOpacity}
            subtitleOverlayBackground={lyricPrefs.subtitleOverlayBackground}
            subtitleUpcomingLyricsBlur={lyricPrefs.subtitleUpcomingLyricsBlur}
            showHarmonySubtitle={lyricPrefs.showHarmonySubtitle}
            harmonySubtitleBackground={lyricPrefs.harmonySubtitleBackground}
            fontStyle={typography.fontStyle}
            fontScale={typography.fontScale}
            subtitleFontScale={typography.subtitleFontScale}
            fontWeight={typography.fontWeight}
            customFontFamily={typography.customFontFamily}
            customFontLabel={typography.customFontLabel}
            fontFallbackFamilies={typography.fontFallbackFamilies}
            subtitleFontInheritsLyrics={typography.subtitleFontInheritsLyrics}
            subtitleFontStyle={typography.subtitleFontStyle}
            subtitleFontWeight={typography.subtitleFontWeight}
            subtitleFontFamily={typography.subtitleFontFamily}
            subtitleFontFallbackFamilies={typography.subtitleFontFallbackFamilies}
            onFontStyleChange={typography.setFontStyle}
            onFontScaleChange={typography.setFontScale}
            onSubtitleFontScaleChange={typography.setSubtitleFontScale}
            onFontWeightChange={typography.setFontWeight}
            onCustomFontChange={typography.setCustomFont}
            onFontFallbackFamiliesChange={typography.setFontFallbackFamilies}
            onSubtitleFontInheritsLyricsChange={typography.setSubtitleFontInheritsLyrics}
            onSubtitleFontStyleChange={typography.setSubtitleFontStyle}
            onSubtitleFontWeightChange={typography.setSubtitleFontWeight}
            onSubtitleFontFamilyChange={typography.setSubtitleFontFamily}
            onSubtitleFontFallbackFamiliesChange={typography.setSubtitleFontFallbackFamilies}
            onVisualizerModeChange={setVisualizerMode}
            onVisualizerOpacityChange={setVisualizerOpacity}
            onToggleHideTranslationSubtitle={lyricPrefs.setHideTranslation}
            onToggleShowSubtitleTranslation={lyricPrefs.setShowSubtitleTranslation}
            onSubtitleContentModeChange={lyricPrefs.setSubtitleContentMode}
            onSubtitleOverlayLayoutChange={lyricPrefs.setSubtitleOverlayLayout}
            onSubtitleOverlayOpacityChange={lyricPrefs.setSubtitleOverlayOpacity}
            onToggleSubtitleOverlayBackground={lyricPrefs.setSubtitleOverlayBackground}
            onToggleSubtitleUpcomingLyricsBlur={lyricPrefs.setSubtitleUpcomingLyricsBlur}
            onToggleShowHarmonySubtitle={lyricPrefs.setShowHarmonySubtitle}
            onToggleHarmonySubtitleBackground={lyricPrefs.setHarmonySubtitleBackground}
            onClose={() => setVisPlaygroundOpen(false)}
          />
        )}

        {/* Genuine Folia ThemePark */}
        {themeParkOpen && (
          <ThemePark
            initialTheme={activeDualTheme}
            isDaylight={isDaylight}
            visualizerMode={visSettings.visualizerMode}
            visualizerTunings={visualizerTunings}
            visualizerOpacity={visSettings.visualizerOpacity}
            backgroundConfig={backgroundConfig}
            showSubtitleTranslation={lyricPrefs.showSubtitleTranslation}
            subtitleContentMode={lyricPrefs.subtitleContentMode}
            subtitleOverlayLayout={lyricPrefs.subtitleOverlayLayout}
            lyricsFontStyle={typography.fontStyle}
            lyricsFontScale={typography.fontScale}
            lyricsFontWeight={typography.fontWeight}
            lyricsCustomFontFamily={typography.customFontFamily}
            onClose={() => setThemeParkOpen(false)}
            onSaveCustomTheme={handleSaveCustomTheme}
            onSaveAiTheme={handleSaveAiTheme}
          />
        )}

        {/* Genuine Folia ThemeQuickEditor */}
        {quickEditorOpen && (
          <ThemeQuickEditor
            onSaveCustomTheme={handleSaveCustomTheme}
            onSaveAiTheme={handleSaveAiTheme}
          />
        )}

        {/* Command Palette (Ctrl+K) */}
        <CommandPaletteOverlay
          isOpen={paletteOpen}
          mode={paletteMode}
          onSelectMode={setPaletteMode}
          onClearMode={() => setPaletteMode('all')}
          onClose={() => setPaletteOpen(false)}
          isDaylight={isDaylight}
          theme={activeTheme}
          playlist={snapshot.playlist}
          currentTrackId={snapshot.trackId}
          stems={snapshot.stems}
          activeStem={snapshot.stemMode}
          visualizerMode={visSettings.visualizerMode}
          backgroundMode={visSettings.visualizerBackgroundMode ?? 'gradient'}
          pauseAfterTrack={pauseAfterTrack}
          volume={snapshot.volume}
          isMuted={snapshot.muted}
          randomVisualizerModePerSong={visSettings.randomVisualizerModePerSong}
          onSelectTrack={(id) => bridge?.selectTrack(id)}
          onSelectStem={(id) => bridge?.setStem(id)}
          onSelectVisualizer={setVisualizerMode}
          onSelectBackground={(mode: VisualizerBackgroundMode) => setVisualizerBackgroundMode(mode)}
          onVolumeChange={(v) => bridge?.setVolume(v)}
          onVolumePreview={(v) => bridge?.setVolume(v)}
          onToggleMute={() => bridge?.toggleMute()}
          onToggleRandomVisualizer={() => handleToggleRandomVisualizerModePerSong(!visSettings.randomVisualizerModePerSong)}
          onOpenLyricsTimeline={() => setLyricsTimelineOpen(true)}
          onOpenVisPlayground={() => {
            setVisPlaygroundSection('visualizer');
            setVisPlaygroundOpen(true);
          }}
          onOpenThemePark={() => setThemeParkOpen(true)}
          onGenerateAITheme={() => void handleGenerateAITheme()}
          onOpenAiThemeSettings={() => setAiSettingsOpen(true)}
          onOpenEqualizer={() => {
            useAudioSettingsStore.getState().openAudioEqualizer();
          }}
          onOpenLyricMatch={() => setLyricMatchOpen(true)}
          onAutoMatchLyrics={() => void handleAutoMatchLyrics()}
          onOpenLyricFile={() => setLyricFileOpen(true)}
          onOpenLyricFilter={() => setLyricFilterOpen(true)}
          onTogglePanel={() => setPanelOpen((v) => !v)}
          onToggleDaylight={handleToggleDaylight}
          onNudgeLyricOffset={(delta) => handleLyricOffsetChange(delta === null ? 0 : lyricOffsetMs + delta)}
          onTogglePauseAfterTrack={handleTogglePauseAfterTrack}
          onBackToStudio={() => bridge?.close()}
          onPrevTrack={() => bridge?.prev()}
          onNextTrack={() => bridge?.next()}
          onOpenPlaylist={() => setPlaylistOpen(true)}
          onOpenVisualizerPicker={() => setPaletteMode('visualizer')}
        />

        {/* AI Theme Provider Settings Modal */}
        <AiThemeSettingsModal
          isOpen={aiSettingsOpen}
          isDaylight={isDaylight}
          config={aiConfig}
          canGenerateNow={Boolean(snapshot.trackId)}
          onClose={() => setAiSettingsOpen(false)}
          onSave={handleSaveAiConfig}
          onSaveAndGenerate={(cfg) => {
            handleSaveAiConfig(cfg);
            void handleGenerateAITheme(cfg);
          }}
        />

        {/* Genuine Folia Lyric Match Window */}
        <YoyoLyricMatchModal
          isOpen={lyricMatchOpen}
          isDaylight={isDaylight}
          trackId={snapshot.trackId}
          title={snapshot.title}
          artist={snapshot.artist}
          coverUrl={snapshot.coverUrl}
          durationSec={snapshot.duration}
          onClose={() => setLyricMatchOpen(false)}
          onApplyMatchedLyrics={handleApplyMatchedLyrics}
        />

        {/* Genuine Folia Lyric File Import/Export Dialog */}
        <LyricFileDialog
          isOpen={lyricFileOpen}
          onClose={() => setLyricFileOpen(false)}
          isDaylight={isDaylight}
          onImportChange={(e) => void handleImportLyricFile(e)}
          canExportCurrent={Boolean(lyricData?.lines.length)}
          isExporting={false}
          onExportCurrent={(fmt) => handleExportLyricFile(fmt)}
          onOpenBatchExport={() => setLyricFileOpen(false)}
        />

        {/* Genuine Folia Lyric Filter & Staff Credits Modal */}
        <LyricFilterSettingsModal
          isOpen={lyricFilterOpen}
          isDaylight={isDaylight}
          currentSongTitle={snapshot.title}
          initialRules={lyricFilter.rules}
          initialStaffPolicy={lyricFilter.staffPolicy}
          initialStaffMinDwellSeconds={lyricFilter.staffMinDwellSeconds}
          initialStaffAbsorbMode={lyricFilter.staffAbsorbMode}
          initialStaffPattern={lyricFilter.staffPattern}
          loadPreviewLyrics={async () => parsedFoliaLyrics}
          onClose={() => setLyricFilterOpen(false)}
          onSave={(draft) => {
            setLyricFilter(draft);
            writeJson(LYRIC_FILTER_KEY, draft);
            showLyricNotice('歌词过滤设置已更新');
          }}
        />

        {volumePopoverOpen && (
          <div
            data-testid="yoyo-volume-popover"
            className="fixed z-[75] pb-3 -mb-3"
            style={
              volumeAnchor
                ? { left: volumeAnchor.left, bottom: volumeAnchor.bottom, transform: 'translateX(-50%)' }
                : { left: '50%', bottom: 96, transform: 'translateX(-50%)' }
            }
            onPointerEnter={cancelVolumeClose}
            onPointerLeave={() => {
              if (!volumeDraggingRef.current) scheduleVolumeClose();
            }}
          >
            <div
              className="flex items-center gap-2.5 rounded-full px-3.5 py-2 backdrop-blur-xl shadow-lg"
              style={{
                backgroundColor: 'var(--pn-glass)',
                color: 'var(--st-t1)',
                boxShadow: 'inset 0 0 0 1px var(--pn-glass-line), var(--pn-glass-shadow)',
              }}
              onWheel={(e) => {
                e.preventDefault();
                const base = snapshot.muted ? 0 : snapshot.volume;
                const next = Math.max(0, Math.min(1, base + (e.deltaY < 0 ? 0.05 : -0.05)));
                bridge?.setVolume(next);
              }}
            >
              <button
                type="button"
                aria-label={snapshot.muted ? '取消静音' : '静音'}
                onClick={() => bridge?.toggleMute()}
                className="grid h-7 w-7 shrink-0 place-items-center rounded-full hover:bg-[var(--st-fill2)]"
              >
                {snapshot.muted || snapshot.volume <= 0 ? <VolumeX size={15} /> : <Volume2 size={15} />}
              </button>
              <input
                type="range"
                aria-label="音量"
                min={0}
                max={1}
                step={0.01}
                value={snapshot.muted ? 0 : snapshot.volume}
                onPointerDown={() => {
                  volumeDraggingRef.current = true;
                  cancelVolumeClose();
                }}
                onChange={(e) => bridge?.setVolume(Number(e.target.value))}
                className="h-1.5 w-28 cursor-pointer accent-[var(--st-accent)]"
              />
              <span className="w-9 shrink-0 text-right text-[11px] tabular-nums text-[color:var(--st-t2)]">
                {Math.round((snapshot.muted ? 0 : snapshot.volume) * 100)}%
              </span>
            </div>
          </div>
        )}

        {!(panelOpen && panelTab === 'controls') && (
          <AudioEqualizerDialog isDaylight={isDaylight} />
        )}

        <LyricsTimelineModal
          isOpen={lyricsTimelineOpen}
          onClose={() => setLyricsTimelineOpen(false)}
          lyrics={lyricData}
          duration={snapshot.duration}
          currentTime={lyricTimeMv}
          onSeek={(sec) => bridge?.seek(Math.max(0, sec - lyricOffsetMs / 1000))}
          disabled={!snapshot.trackId}
          theme={activeTheme}
          isDaylight={isDaylight}
        />

        <div
          data-testid="yoyo-status-toast-stack"
          className="status-toast-stack pointer-events-none fixed right-4 top-[56px] z-[210] flex flex-col items-end gap-2 md:right-8"
        >
          <AnimatePresence>
            {[...statusToasts].reverse().map((entry) => (
              <StatusToast
                key={entry.key}
                toast={{ ...entry.message, toastKey: entry.key, toastRevision: entry.revision, isDaylight }}
              />
            ))}
          </AnimatePresence>
        </div>
      </div>
    </SettingsKitThemeContext.Provider>
  );
};
