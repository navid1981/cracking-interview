import type { KeyboardEvent } from 'react';
import ModeHelp from '../ModeHelp';
import { isChromeTab, type InputSource } from '../../services/inputSources';
import type { HotkeysConfig } from '../../services/hotkeys';
import type { UserSubscription, UsageStats } from '../../services/supabase';

interface Props {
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
                <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
                  <path d="M14 3v5h5M9 13h6M9 17h4" />
                </svg>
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
                <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M4 8a2 2 0 0 1 2-2h1.5l1.5-2h6l1.5 2H18a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" />
                  <circle cx="12" cy="12.5" r="3.5" />
                </svg>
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
              <>📊 {usageStats ? <>{usageStats.requests_used}/{usageStats.requests_limit} · 🎧 {(usageStats.audio_seconds_used / 3600).toFixed(1)}/{usageStats.audio_seconds_limit / 3600}h</> : '...'}</>
            ) : usingByoKey ? (
              <>🔑 BYO Key</>
            ) : (
              <>🎁 {freeCallsUsed}/{freeCallLimitLabel} calls</>
            )}
          </span>
        )}
        {setup.oneTimeMissing > 0 && (
          <button
            className="setup-badge"
            onClick={onShowSetup}
            title="Some setup steps are missing. Click to see them."
          >
            ⚠ Setup {setup.steps.filter(s => s.done).length}/{setup.steps.length}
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
          className="settings-btn"
        >
          ⚙️
        </button>
      </div>
    </header>
  );
}
