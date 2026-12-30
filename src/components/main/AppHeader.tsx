import Icon from '../Icon';
import type { KeyboardEvent, ReactNode } from 'react';
import ModeHelp from '../ModeHelp';
import { isChromeTab, type InputSource } from '../../services/inputSources';
import type { HotkeysConfig } from '../../services/hotkeys';
import type { UserSubscription, UsageStats } from '../../services/supabase';

interface Props {
  quickSelector?: ReactNode;
  selectedTab: InputSource | null;
  useScreenshot: boolean;
  onUseScreenshotChange: (screenshot: boolean) => void;
  isLoading: boolean;
  /** Tooltip text with the "solve now with <hotkey>" suffix. */
  withHotkey: (label: string, hotkey?: string) => string;
  hotkeys: HotkeysConfig | null;
  isMacPlatform: boolean;
  isPaidUser: boolean;
  subscription: UserSubscription | null;
  usageStats: UsageStats | null;
  proRequestLimitLabel: number | string;
  usingByoKey: boolean;
  freeCallsUsed: number;
  freeCallLimitLabel: number | string;
  onOpenSettings: () => void;
  setup: { oneTimeMissing: number; steps: Array<{ done: boolean }> };
  onShowSetup: () => void;
  cdpReady: boolean;
  chromeConnectionMode: 'user' | 'app' | 'none';
  isOpeningChrome: boolean;
  onOpenChrome: () => void;
}

export default function AppHeader({
  quickSelector,
  selectedTab, useScreenshot, onUseScreenshotChange, isLoading, withHotkey, hotkeys, isMacPlatform,
  isPaidUser, subscription, usageStats, proRequestLimitLabel, usingByoKey, freeCallsUsed, freeCallLimitLabel,
  onOpenSettings, setup, onShowSetup, cdpReady, chromeConnectionMode, isOpeningChrome, onOpenChrome,
}: Props) {
  return (
    <header className="app-header">
      <div className="header-left">
        <img src="/icon.png" alt="CrackingInterview" className="app-icon-img" />
        {/* Only Chrome tabs have a choice; displays are always Screenshot, Audio has no capture mode */}
        {selectedTab && isChromeTab(selectedTab) && (() => {
          const screenshotActive = useScreenshot;
          return (
            <div
              className={`mode-segment ${screenshotActive ? 'is-screenshot' : ''}`}
              role="radiogroup"
              aria-label="Input mode"
            >
              <span className="mode-segment-thumb" aria-hidden="true" />
              <button
                type="button"
                role="radio"
                aria-checked={!screenshotActive}
                aria-label="Content Capture"
                className={`mode-segment-btn ${!screenshotActive ? 'active' : ''}`}
                onClick={() => onUseScreenshotChange(false)}
                disabled={isLoading}
                title={withHotkey('Content Capture', hotkeys?.text)}
              >
                <Icon name="file" size={17} />
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={screenshotActive}
                aria-label="Screenshot Capture"
                className={`mode-segment-btn ${screenshotActive ? 'active' : ''}`}
                onClick={() => onUseScreenshotChange(true)}
                disabled={isLoading}
                title={withHotkey('Screenshot Capture', hotkeys?.screenshot)}
              >
                <Icon name="camera" size={17} />
              </button>
            </div>
          );
        })()}
        {/* Always available: compares Content, Screenshot, Live audio and Selected text */}
        <ModeHelp
          isMac={isMacPlatform}
          textHotkey={hotkeys?.text}
          screenshotHotkey={hotkeys?.screenshot}
          selectionHotkey={hotkeys?.capture_selection}
          audioHotkey={hotkeys?.audio_toggle}
          isPro={isPaidUser}
        />
      </div>
      {quickSelector}
      <div className="header-right">
        {/* Quota Display */}
        {subscription && (
          <span
            className="quota-badge"
            title={
              isPaidUser
                ? `${usageStats?.requests_used ?? '?'} of ${proRequestLimitLabel} AI calls used this month${usageStats ? ` · ${(usageStats.audio_seconds_used / 3600).toFixed(1)} of ${usageStats.audio_seconds_limit / 3600} audio hours` : ''}${usageStats?.period_end ? ` · Resets ${usageStats.period_end.toLocaleDateString()}` : ''}`
                : usingByoKey
                  ? 'Using your own Gemini API key (unlimited) · Click to manage it in AI Models'
                  : `${freeCallsUsed} of ${freeCallLimitLabel} lifetime free calls used`
            }
            {...(!isPaidUser && {
              role: 'button',
              tabIndex: 0,
              style: { cursor: 'pointer' },
              onClick: onOpenSettings,
              onKeyDown: (e: KeyboardEvent) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onOpenSettings();
                }
              },
            })}
          >
            {isPaidUser ? (
              <><Icon name="usage" size={14} /> {usageStats ? <>{usageStats.requests_used}/{usageStats.requests_limit} · <Icon name="headphones" size={14} /> {(usageStats.audio_seconds_used / 3600).toFixed(1)}/{usageStats.audio_seconds_limit / 3600}h</> : '...'}</>
            ) : usingByoKey ? (
              <><Icon name="key" size={14} /> BYO Key</>
            ) : (
              <><Icon name="gift" size={14} /> {freeCallsUsed}/{freeCallLimitLabel} calls</>
            )}
          </span>
        )}
        {setup.oneTimeMissing > 0 && (
          <button
            className="setup-badge"
            onClick={onShowSetup}
            title="Some setup steps are missing. Click to see them."
          >
            <Icon name="alert" size={14} /> Setup {setup.steps.filter(s => s.done).length}/{setup.steps.length}
          </button>
        )}
        {/* Chrome status as an icon: green dot = connected, grey = click to open */}
        {cdpReady ? (
          <span
            className="chrome-status is-ready"
            role="img"
            aria-label="Chrome Ready"
            title={
              chromeConnectionMode === 'user'
                ? 'Chrome Ready · Connected to your existing Chrome browser'
                : 'Chrome Ready · Connected to a Chrome window opened by this app'
            }
          >
            <svg className="chrome-logo" viewBox="0 0 48 48" width="18" height="18" aria-hidden="true">
              <circle cx="24" cy="24" r="12" fill="#fff"/>
              <path d="M24,12H44.78a24,24,0,0,0-41.56.003L13.61,30l.01-.002A12,12,0,0,1,24,12Z" fill="#EA4335"/>
              <circle cx="24" cy="24" r="9.5" fill="#1a73e8"/>
              <path d="M34.39,30L24,48A24,24,0,0,0,44.78,12H24l-.003.009A12,12,0,0,1,34.39,30Z" fill="#FBBC04"/>
              <path d="M13.61,30L3.22,12.01A24,24,0,0,0,24,48L34.39,30l-.007-.007A12,12,0,0,1,13.61,30Z" fill="#34A853"/>
            </svg>
            <span className="chrome-status-dot" />
          </span>
        ) : (
          <button
            className={`chrome-status is-off${isOpeningChrome ? ' is-opening' : ''}`}
            onClick={onOpenChrome}
            disabled={isOpeningChrome}
            aria-label="Open Chrome"
            title={isOpeningChrome ? 'Opening Chrome… check Chrome for a permission dialog' : 'Chrome not connected · Click to open Chrome'}
          >
            <svg className="chrome-logo" viewBox="0 0 48 48" width="18" height="18" aria-hidden="true">
              <circle cx="24" cy="24" r="12" fill="#fff"/>
              <path d="M24,12H44.78a24,24,0,0,0-41.56.003L13.61,30l.01-.002A12,12,0,0,1,24,12Z" fill="#EA4335"/>
              <circle cx="24" cy="24" r="9.5" fill="#1a73e8"/>
              <path d="M34.39,30L24,48A24,24,0,0,0,44.78,12H24l-.003.009A12,12,0,0,1,34.39,30Z" fill="#FBBC04"/>
              <path d="M13.61,30L3.22,12.01A24,24,0,0,0,24,48L34.39,30l-.007-.007A12,12,0,0,1,13.61,30Z" fill="#34A853"/>
            </svg>
            <span className="chrome-status-dot" />
          </button>
        )}
        <button 
          onClick={onOpenSettings}
          className="settings-btn" aria-label="Settings" title="Settings"
        >
          <Icon name="settings" size={20} />
        </button>
      </div>
    </header>
  );
}
