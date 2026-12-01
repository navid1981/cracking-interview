import type { UsageStats } from '../../services/supabase';
import { usageBarBackground } from './usageBar';

interface Props {
  email: string | undefined;
  isPaidUser: boolean;
  usageStats: UsageStats | null;
  freeCallsUsed: number;
  freeCallLimit: number | undefined;
  freeCallLimitLabel: number | string;
  proRequestLimitLabel: number | string;
  proAudioHoursLabel: number | string;
  proModelNames: string;
  hasStripeCustomer: boolean;
  isSubscribing: boolean;
  onSubscribe: () => void;
  onManageSubscription: () => void;
  onSignOut: () => void;
}

export default function AccountSettingsTab({
  email, isPaidUser, usageStats, freeCallsUsed, freeCallLimit, freeCallLimitLabel,
  proRequestLimitLabel, proAudioHoursLabel, proModelNames, hasStripeCustomer,
  isSubscribing, onSubscribe, onManageSubscription, onSignOut,
}: Props) {
  const callsPct = isPaidUser && usageStats
    ? Math.min(100, (usageStats.requests_used / usageStats.requests_limit) * 100)
    : freeCallLimit ? Math.min(100, (freeCallsUsed / freeCallLimit) * 100) : 0;

  return (
    <>
      <div className="account-section">
        <div className="account-info">
          <div className="account-avatar">
            {email?.charAt(0).toUpperCase() || '?'}
          </div>
          <div className="account-details">
            <div className="account-email">{email}</div>
            <div className="account-tier">
              {isPaidUser ? (
                <span className="tier-badge pro">✨ Pro Subscriber</span>
              ) : (
                <span className="tier-badge free">🎁 Free Tier</span>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="form-group">
        <label>AI Calls {isPaidUser ? 'This Month' : '(Lifetime)'}:</label>
        <div className="usage-bar-container">
          <div
            className="usage-bar"
            style={{ width: `${callsPct}%`, background: usageBarBackground(callsPct) }}
          />
        </div>
        <div className="usage-text">
          {isPaidUser ? (
            <>
              <span>{usageStats?.requests_used || 0} / {proRequestLimitLabel} requests</span>
              <span className="usage-reset">Resets {usageStats?.period_end?.toLocaleDateString()}</span>
            </>
          ) : (
            <>
              <span>{freeCallsUsed} / {freeCallLimitLabel} lifetime free calls used</span>
            </>
          )}
        </div>
      </div>

      {isPaidUser && usageStats && (() => {
        const audioPct = Math.min(100, (usageStats.audio_seconds_used / usageStats.audio_seconds_limit) * 100);
        return (
          <div className="form-group">
            <label>Live Audio Listening This Month:</label>
            <div className="usage-bar-container">
              <div
                className="usage-bar"
                style={{ width: `${audioPct}%`, background: usageBarBackground(audioPct) }}
              />
            </div>
            <div className="usage-text">
              <span>{(usageStats.audio_seconds_used / 3600).toFixed(1)} / {usageStats.audio_seconds_limit / 3600} hours</span>
              <span className="usage-reset">Resets {usageStats.period_end?.toLocaleDateString()}</span>
            </div>
          </div>
        );
      })()}

      {!isPaidUser && (
        <div className="upgrade-section">
          <h4>🚀 Upgrade to Pro</h4>
          <ul className="upgrade-benefits">
            <li>✓ Stealth mode: hidden hotkeys and hidden window</li>
            <li>✓ {proRequestLimitLabel} AI requests per month</li>
            <li>✓ {proAudioHoursLabel} hours live audio listening per month</li>
            {proModelNames && <li>✓ {proModelNames}</li>}
            <li>✓ Audio input with transcription</li>
          </ul>
          <button
            className="action-btn primary upgrade-btn"
            onClick={onSubscribe}
            disabled={isSubscribing}
          >
            {isSubscribing ? '⏳ Loading...' : '💳 Subscribe to Pro'}
          </button>
        </div>
      )}

      {isPaidUser && hasStripeCustomer && (
        <div className="manage-subscription">
          <button
            className="action-btn secondary"
            style={{ width: '100%' }}
            onClick={onManageSubscription}
          >
            📋 Manage Subscription
          </button>
        </div>
      )}

      <div className="sign-out-section">
        <button
          className="action-btn secondary"
          onClick={onSignOut}
          style={{ width: '100%', marginTop: '20px' }}
        >
          🚪 Sign Out
        </button>
      </div>
    </>
  );
}
