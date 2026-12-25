import React from 'react';
import ReactDOM from 'react-dom/client';
import '../i18n/config';
import '../index.css';
import '../components/modal/settings/kit/kit.css';
import '../components/floating-player/bottomDock.css';
import './yoyo-theme.css';
import '../stores/useMotionSettingsStore';
import { installNativeDragGuard } from '../utils/nativeDragGuard';
import { installLyricFallbackPolicy } from '../services/lyricFallback/policy';
import { registerLyricFallbackPlatforms } from '../services/lyricFallback/register';
import { YoyoFoliaApp } from './YoyoFoliaApp';

installNativeDragGuard();
installLyricFallbackPolicy();
registerLyricFallbackPlatforms();

class ImmersiveErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex h-screen w-screen flex-col items-center justify-center gap-3 bg-zinc-950 p-6 text-center text-zinc-100">
          <div className="text-base font-semibold">沉浸式界面渲染异常</div>
          <div className="max-w-lg rounded-lg bg-white/5 px-4 py-2 text-xs text-red-300">
            {this.state.error.message}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-full bg-white/15 px-4 py-1.5 text-xs hover:bg-white/25"
            >
              重新加载
            </button>
            <button
              type="button"
              onClick={() => (window.parent as { __YOYO_IMMERSIVE_BRIDGE__?: { close?: () => void } })?.__YOYO_IMMERSIVE_BRIDGE__?.close?.()}
              className="rounded-full bg-white/10 px-4 py-1.5 text-xs hover:bg-white/20"
            >
              返回工作台
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Could not find #root element');
}

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <ImmersiveErrorBoundary>
      <YoyoFoliaApp />
    </ImmersiveErrorBoundary>
  </React.StrictMode>,
);
