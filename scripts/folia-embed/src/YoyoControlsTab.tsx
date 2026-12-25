import React from 'react';
import { ArrowUpDown, Check, Moon, RefreshCw, Settings, Sparkle, Sparkles, Sun } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Theme, ThemeMode, VisualizerMode } from '../types';
import type { ThemeSourceModel } from '../hooks/themeControllerState';
import { useThemeSyncAction } from '../hooks/useThemeSyncAction';
import { Button } from '../components/modal/settings/kit';
import AudioEqualizerDialog from '../components/panelTab/AudioEqualizerDialog';
import AppearanceSection from '../components/panelTab/controls/AppearanceSection';
import SoundTiles from '../components/panelTab/controls/SoundTiles';
import ThemeSourceRow from '../components/panelTab/controls/ThemeSourceRow';
import VolumeRow from '../components/panelTab/controls/VolumeRow';
import { GroupLine } from '../components/panelTab/shell/GroupLine';
import { PanelIconButton } from '../components/panelTab/shell/PanelIconButton';
import { Segments } from '../components/panelTab/shell/Segments';

interface YoyoThemeNameRowProps {
    theme: Theme;
    themeSourceModel: ThemeSourceModel;
    defaultTheme: Theme;
    daylightTheme: Theme;
    onGenerateAITheme: () => void;
    isGeneratingTheme: boolean;
    canGenerateAITheme: boolean;
    onOpenAiSettings: () => void;
    aiModelLabel?: string;
    isDaylight: boolean;
    onToggleDaylight: () => void;
}

const YoyoThemeNameRow: React.FC<YoyoThemeNameRowProps> = ({
    theme,
    themeSourceModel,
    defaultTheme,
    daylightTheme,
    onGenerateAITheme,
    isGeneratingTheme,
    canGenerateAITheme,
    onOpenAiSettings,
    aiModelLabel,
    isDaylight,
    onToggleDaylight,
}) => {
    const { t } = useTranslation();
    const { themeSyncState, runThemeSync } = useThemeSyncAction();
    const hasSync = themeSourceModel.activeSource !== 'default';

    const formatThemeDisplayName = (name: string) => {
        if (themeSourceModel.activeSource !== 'default') {
            return name;
        }

        return name === defaultTheme.name
            ? t('theme.midnightDefault')
            : (name === daylightTheme.name ? t('theme.daylightDefault') : name);
    };

    return (
        <div className="flex min-h-11 flex-wrap items-center gap-x-3 py-1.5">
            <span className="min-w-0 flex-[1_1_72px] truncate text-[13px] text-[color:var(--st-t2)]">
                {formatThemeDisplayName(themeSourceModel.current.label || theme.name)}
            </span>
            <span className="ml-auto flex max-w-full items-center gap-1.5">
                <Segments
                    size="m"
                    value={isDaylight ? 'light' : 'dark'}
                    onChange={() => onToggleDaylight()}
                    options={[
                        { value: 'light', label: t('options.daylightModeLight'), icon: <Sun size={15} />, iconOnly: true },
                        { value: 'dark', label: t('options.daylightModeDark'), icon: <Moon size={15} />, iconOnly: true },
                    ]}
                />
                <Button
                    icon={themeSourceModel.hasLocalAiTheme && !isGeneratingTheme ? Sparkles : Sparkle}
                    onClick={onGenerateAITheme}
                    disabled={isGeneratingTheme || !canGenerateAITheme}
                >
                    {isGeneratingTheme ? t('ui.generatingTheme') : t('ui.generateAITheme')}
                </Button>
                <PanelIconButton
                    size="s"
                    filled
                    label={aiModelLabel ? `AI 模型设置 (${aiModelLabel})` : 'AI 模型设置'}
                    data-testid="yoyo-ai-model-settings-btn"
                    onClick={onOpenAiSettings}
                >
                    <Settings size={15} />
                </PanelIconButton>
                {/* Opens its width at the row's end when there is a theme to sync. */}
                <span
                    inert={!hasSync}
                    className={`st-t-move grid transition-[grid-template-columns,opacity,margin] ${hasSync ? 'grid-cols-[1fr]' : '-ml-1.5 grid-cols-[0fr] opacity-0'}`}
                >
                    <span className="min-w-0 overflow-hidden">
                        <PanelIconButton
                            size="s"
                            filled
                            label={themeSyncState === 'syncing'
                                ? t('ui.syncing')
                                : themeSyncState === 'complete'
                                    ? t('ui.synced')
                                    : t('commandPalette.commands.sync-now.title')}
                            disabled={themeSyncState === 'syncing'}
                            onClick={() => void runThemeSync()}
                        >
                            {themeSyncState === 'syncing' ? (
                                <RefreshCw size={15} className="animate-spin" />
                            ) : themeSyncState === 'complete' ? (
                                <Check size={15} className="text-[color:var(--st-ok)]" strokeWidth={3} />
                            ) : (
                                <ArrowUpDown size={15} />
                            )}
                        </PanelIconButton>
                    </span>
                </span>
            </span>
        </div>
    );
};

interface YoyoControlsTabProps {
    loopMode: 'off' | 'all' | 'one';
    onToggleLoop: () => void;
    onGenerateAITheme: () => void;
    isGeneratingTheme: boolean;
    canGenerateAITheme: boolean;
    onOpenAiSettings: () => void;
    aiModelLabel?: string;
    theme: Theme;
    onThemeChange: (theme: Theme) => void;
    onBgModeChange: (mode: ThemeMode) => void;
    hasCustomTheme: boolean;
    themeSourceModel: ThemeSourceModel;
    defaultTheme: Theme;
    daylightTheme: Theme;
    visualizerMode: VisualizerMode;
    onVisualizerModeChange: (mode: VisualizerMode) => void;
    useCoverColorBg: boolean;
    onToggleCoverColorBg: (enable: boolean) => void;
    transparentPlayerBackground: boolean;
    onToggleTransparentPlayerBackground: (enable: boolean) => void;
    isDaylight: boolean;
    onToggleDaylight: () => void;
    volume: number;
    isMuted: boolean;
    onVolumePreview: (val: number) => void;
    onVolumeChange: (val: number) => void;
    onToggleMute: () => void;
    loopToggleDisabled?: boolean;
    onClosePanel?: () => void;
}

const YoyoControlsTab: React.FC<YoyoControlsTabProps> = ({
    loopMode,
    onToggleLoop,
    onGenerateAITheme,
    isGeneratingTheme,
    canGenerateAITheme,
    onOpenAiSettings,
    aiModelLabel,
    theme,
    onThemeChange,
    onBgModeChange,
    hasCustomTheme,
    themeSourceModel,
    defaultTheme,
    daylightTheme,
    visualizerMode,
    onVisualizerModeChange,
    useCoverColorBg,
    onToggleCoverColorBg,
    transparentPlayerBackground,
    onToggleTransparentPlayerBackground,
    isDaylight,
    onToggleDaylight,
    volume,
    isMuted,
    onVolumePreview,
    onVolumeChange,
    onToggleMute,
    loopToggleDisabled = false,
    onClosePanel,
}) => (
    <div>
        <VolumeRow
            volume={volume}
            isMuted={isMuted}
            onVolumePreview={onVolumePreview}
            onVolumeChange={onVolumeChange}
            onToggleMute={onToggleMute}
        />
        <SoundTiles
            loopMode={loopMode}
            onToggleLoop={onToggleLoop}
            loopToggleDisabled={loopToggleDisabled}
        />

        <GroupLine />

        <AppearanceSection
            theme={theme}
            onThemeChange={onThemeChange}
            isDaylight={isDaylight}
            visualizerMode={visualizerMode}
            onVisualizerModeChange={onVisualizerModeChange}
            useCoverColorBg={useCoverColorBg}
            onToggleCoverColorBg={onToggleCoverColorBg}
            transparentPlayerBackground={transparentPlayerBackground}
            onToggleTransparentPlayerBackground={onToggleTransparentPlayerBackground}
            onClosePanel={onClosePanel}
        />

        <GroupLine />

        <ThemeSourceRow
            themeSourceModel={themeSourceModel}
            onBgModeChange={onBgModeChange}
            hasCustomTheme={hasCustomTheme}
            defaultTheme={defaultTheme}
            daylightTheme={daylightTheme}
            isDaylight={isDaylight}
        />
        <YoyoThemeNameRow
            theme={theme}
            themeSourceModel={themeSourceModel}
            defaultTheme={defaultTheme}
            daylightTheme={daylightTheme}
            onGenerateAITheme={onGenerateAITheme}
            isGeneratingTheme={isGeneratingTheme}
            canGenerateAITheme={canGenerateAITheme}
            onOpenAiSettings={onOpenAiSettings}
            aiModelLabel={aiModelLabel}
            isDaylight={isDaylight}
            onToggleDaylight={onToggleDaylight}
        />

        <AudioEqualizerDialog isDaylight={isDaylight} />
    </div>
);

export default YoyoControlsTab;
