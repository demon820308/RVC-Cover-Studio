import React from 'react';
import { useTranslation } from 'react-i18next';
import type { LyricData, SongResult } from '../types';
import { LyricMatchWindow } from '../components/modal/lyric-match/LyricMatchWindow';
import { useLyricMatchSearch } from '../components/modal/lyric-match/useLyricMatchSearch';
import { fetchLyricsForMatchSource } from '../utils/lyrics/lyricMatchSources';
import { getMatchResultAlbumName, getMatchResultArtists, getMatchResultCoverUrl } from '../utils/lyrics/matchResult';
import { formatSongName } from '../utils/songNameFormatter';

interface YoyoLyricMatchModalProps {
  isOpen: boolean;
  isDaylight: boolean;
  trackId: string;
  title: string;
  artist: string;
  coverUrl: string;
  durationSec: number;
  onClose: () => void;
  onApplyMatchedLyrics: (lyrics: LyricData) => Promise<void>;
}

export const YoyoLyricMatchModal: React.FC<YoyoLyricMatchModalProps> = ({
  isOpen,
  isDaylight,
  trackId,
  title,
  artist,
  coverUrl,
  durationSec,
  onClose,
  onApplyMatchedLyrics,
}) => {
  const { t } = useTranslation();

  if (!isOpen) return null;

  return (
    <YoyoLyricMatchModalInner
      isDaylight={isDaylight}
      trackId={trackId}
      title={title}
      artist={artist}
      coverUrl={coverUrl}
      durationSec={durationSec}
      onClose={onClose}
      onApplyMatchedLyrics={onApplyMatchedLyrics}
      t={(k, d) => t(k, { defaultValue: d ?? k })}
    />
  );
};

const YoyoLyricMatchModalInner: React.FC<Omit<YoyoLyricMatchModalProps, 'isOpen'> & { t: (k: string, d?: string) => string }> = ({
  isDaylight,
  trackId,
  title,
  artist,
  coverUrl,
  durationSec,
  onClose,
  onApplyMatchedLyrics,
  t,
}) => {
  const songInfo = {
    title: title || '',
    artist: artist || '',
    album: '',
    duration: Math.max(0, Number(durationSec) || 0),
    durationMs: Math.round(Math.max(0, Number(durationSec) || 0) * 1000),
  };

  const search = useLyricMatchSearch(trackId || title || 'yoyo-song', songInfo, {
    ready: Boolean(title),
  });

  const chosen = search.selectedResult;
  const preview = chosen
    ? {
        coverUrl: getMatchResultCoverUrl(chosen, search.source) || coverUrl,
        title: formatSongName(chosen),
        artist: getMatchResultArtists(chosen),
        album: getMatchResultAlbumName(chosen),
      }
    : {
        coverUrl,
        title: title || 'YoYo RVC Studio',
        artist: artist || 'YoYo RVC',
        album: '',
      };

  const handleSave = async (result: SongResult) => {
    const fetched = await fetchLyricsForMatchSource(search.source, result);
    if (!fetched?.lyrics) return;
    await onApplyMatchedLyrics(fetched.lyrics);
    onClose();
  };

  return (
    <LyricMatchWindow
      search={search}
      isDaylight={isDaylight}
      onClose={onClose}
      songLine={[title, artist].filter(Boolean).join(' · ')}
      showsDurationMatch={durationSec > 0}
      preview={preview}
      savingLabel={t('localMusic.saving', '保存中...')}
      onSave={handleSave}
      overAllLayers={true}
      closesOnBackdropClick={true}
    />
  );
};
