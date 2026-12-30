import Icon from '../Icon';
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
  onListen: () => void;
  hasDraft: boolean;
  audioPhase: 'offline' | 'connecting' | 'listening' | 'reconnecting';
  isMacPlatform: boolean;
}

export default function SourceBar({
  allSources, selectedTab, onSelectSource, onOpenSources, cdpReady, isPaidUser, onOpenChrome,
  onRefresh, isRefreshing, onSolve, isLoading, audioLockedForFree, solveHotkey, solveHotkeyRaw,
  solveActionLabel, useScreenshot, hotkeys, onListen, hasDraft, audioPhase, isMacPlatform,
}: Props) {
  const audio = !!selectedTab && isAudio(selectedTab);
  const active = audioPhase !== 'offline';
  const screenshot = selectedTab && (isDisplay(selectedTab) || useScreenshot);
  const shortcut = hotkeys?.[audio ? 'audio_toggle' : screenshot ? 'screenshot' : 'text'];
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
          {audio ? (
            <button type="button" className={`listen-button${active ? ' is-active' : ''}`}
              onClick={onListen} disabled={audioLockedForFree}
              title={active ? 'Stop listening without sending' : 'Listen to system audio'}>
              <Icon name={active ? "stop" : "headphones"} /> {active ? 'Stop' : 'Listen'}
            </button>
          ) : <button
            onClick={onRefresh}
            className={`refresh-btn ${isRefreshing ? 'refreshing' : ''}`}
            title="Refresh Input Sources"
            disabled={isRefreshing}
          >
            <Icon name="refresh" size={18} />
          </button>}
          <button 
            onClick={onSolve}
            disabled={!selectedTab || audioLockedForFree || (audio ? !hasDraft : isLoading)}
            className="solve-button"
            title={audioLockedForFree ? 'Audio input requires Pro subscription' : solveHotkey ? `${solveActionLabel} (${solveHotkey})` : undefined}
            aria-keyshortcuts={solveHotkeyRaw || undefined}
          >
            <span className="solve-button-label">
              {!audio && <Icon name={screenshot ? "camera" : "file"} />}Solve
              {shortcut && !audioLockedForFree && (
                <HotkeyKeys hotkey={shortcut} isMac={isMacPlatform} size="compact" className="solve-button-hotkey" />
              )}
            </span>
          </button>
        </div>
      </div>

    </div>
  );
}
