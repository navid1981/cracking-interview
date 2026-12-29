import TabDropdown from '../TabDropdown';
import HotkeyKeys from '../HotkeyKeys';
import { isAudio, isDisplay, type InputSource } from '../../services/inputSources';
import type { HotkeysConfig } from '../../services/hotkeys';

interface Props {
  allSources: InputSource[];
  selectedTab: InputSource | null;
  onSelectSource: (source: InputSource) => void;
  /** Dropdown opened: quiet background refresh of Chrome tabs. */
  onOpenSources: () => void;
  cdpReady: boolean;
  isPaidUser: boolean;
  onOpenChrome: () => void;
  onRefresh: () => void;
  isRefreshing: boolean;
  onSolve: () => void;
  isLoading: boolean;
  audioLockedForFree: boolean;
  solveHotkey: string;
  solveHotkeyRaw: string;
  solveActionLabel: string;
  useScreenshot: boolean;
  hotkeys: HotkeysConfig | null;
  isRecordingAudio: boolean;
  audioPhase?: 'offline' | 'connecting' | 'listening' | 'reconnecting';
  isMacPlatform: boolean;
}

export default function SourceBar({
  allSources, selectedTab, onSelectSource, onOpenSources, cdpReady, isPaidUser, onOpenChrome,
  onRefresh, isRefreshing, onSolve, isLoading, audioLockedForFree, solveHotkey, solveHotkeyRaw,
  solveActionLabel, useScreenshot, hotkeys, isRecordingAudio, audioPhase, isMacPlatform,
}: Props) {
  const audio = !!selectedTab && isAudio(selectedTab);
  const connecting = audio && (audioPhase === 'connecting' || audioPhase === 'reconnecting');
  return (
    <div className="top-bar">
      <div className="input-source-container">
        <label>Input Source</label>
        <div className="input-with-refresh">
          <TabDropdown
            sources={allSources}
            selectedSource={selectedTab}
            onSelect={onSelectSource}
            disabled={false}
            onOpen={onOpenSources}
            chromeConnected={cdpReady}
            isPro={isPaidUser}
            onOpenChrome={onOpenChrome}
          />
          <button
            onClick={onRefresh}
            className={`refresh-btn ${isRefreshing ? 'refreshing' : ''}`}
            title="Refresh Input Sources"
            disabled={isRefreshing}
          >
            🔄
          </button>
          <button 
            onClick={onSolve}
            disabled={(isLoading && !audio) || !selectedTab || audioLockedForFree || connecting}
            className="solve-button"
            title={audioLockedForFree ? 'Audio input requires Pro subscription' : solveHotkey ? `${solveActionLabel} (${solveHotkey})` : undefined}
            aria-keyshortcuts={solveHotkeyRaw || undefined}
          >
            {/* Every label is stacked in one grid cell; only the current one is visible.
                The button is as wide as the widest label, so its size never changes. */}
            <span className="solve-button-labels">
              {([
                { key: 'solve', text: `${selectedTab && (isDisplay(selectedTab) || useScreenshot) ? '📸' : '📝'} Solve`, hotkey: hotkeys?.[selectedTab && (isDisplay(selectedTab) || useScreenshot) ? 'screenshot' : 'text'] },
                { key: 'audio', text: '🎧 Solve', hotkey: hotkeys?.audio_toggle },
                { key: 'offline', text: 'Reconnect', hotkey: hotkeys?.audio_toggle },
                { key: 'connecting', text: audioPhase === 'reconnecting' ? 'Reconnecting…' : 'Connecting…', hotkey: undefined },
              ] as const).map(v => {
                const current = !audio ? 'solve' : connecting ? 'connecting' : isRecordingAudio || audioLockedForFree ? 'audio' : 'offline';
                const showHotkey = !!v.hotkey && !audioLockedForFree;
                return (
                  <span key={v.key} className={`solve-button-label ${v.key === current ? '' : 'is-hidden'}`} aria-hidden={v.key !== current}>
                    {v.text}
                    {showHotkey && (
                      <HotkeyKeys hotkey={v.hotkey!} isMac={isMacPlatform} size="compact" className="solve-button-hotkey" />
                    )}
                  </span>
                );
              })}
            </span>
          </button>
        </div>
      </div>

    </div>
  );
}
