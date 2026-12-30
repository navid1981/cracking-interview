import { useState } from 'react';
import Icon from '../Icon';
import type { RenewalResult, UsageStats } from '../../services/supabase';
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
  cancelling?: boolean;
  pastDue?: boolean;
  audioActive?: boolean;
  onRenew?: (periodStart: string) => Promise<RenewalResult>;
  onSignOut: () => void;
}

function Renewal({ stats, renew }: { stats: UsageStats; renew: NonNullable<Props['onRenew']> }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      const result = await renew(stats.period_start.toISOString());
      setPending(true);
      setMessage('url' in result
        ? 'Complete payment in Stripe. Both limits reset after payment is confirmed.'
        : 'Waiting for payment confirmation. Your usage will refresh automatically.');
    } catch (error) {
      setPending(false);
      setMessage(error instanceof Error ? error.message : 'Check Manage Subscription before retrying.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="upgrade-section">
      <h4>Monthly limit reached</h4>
      <p>Wait until {stats.period_end.toLocaleDateString()} or review and pay in Stripe to start a new Pro month.
        Unused time and allowances won’t roll over or be credited.</p>
      {message && (pending ? <p role="status">{message}</p> : (
        <p role="alert" className="renewal-error">
          <strong>Renewal error:</strong> {message}
        </p>
      ))}
      <button className="action-btn primary upgrade-btn" disabled={busy} onClick={submit}>
        {busy ? 'Opening Stripe…' : pending ? 'Check or reopen Stripe' : 'Renew early'}
      </button>
    </section>
  );
}

export default function AccountSettingsTab({
  email, isPaidUser, usageStats, freeCallsUsed, freeCallLimit, freeCallLimitLabel,
  proRequestLimitLabel, proAudioHoursLabel, proModelNames, hasStripeCustomer,
  isSubscribing, onSubscribe, onManageSubscription, onSignOut, onRenew, cancelling, pastDue, audioActive,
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
                <span className="tier-badge pro"><Icon name="spark" /> Pro Subscriber</span>
              ) : (
                <span className="tier-badge free"><Icon name="gift" /> Free Tier</span>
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

      {pastDue && <p>Payment is overdue. Update your payment method in Manage Subscription.</p>}
      {!isPaidUser && !pastDue && (
        <div className="upgrade-section">
          <h4><Icon name="spark" /> Upgrade to Pro</h4>
          <ul className="upgrade-benefits">
            <li><Icon name="check" /> Stealth mode: hidden hotkeys and hidden window</li>
            <li><Icon name="check" /> {proRequestLimitLabel} AI requests per month</li>
            <li><Icon name="check" /> {proAudioHoursLabel} hours live audio listening per month</li>
            {proModelNames && <li><Icon name="check" /> {proModelNames}</li>}
            <li><Icon name="check" /> Audio input with transcription</li>
          </ul>
          <button
            className="action-btn primary upgrade-btn"
            onClick={onSubscribe}
            disabled={isSubscribing}
          >
            {isSubscribing ? <><Icon name="clock" /> Loading...</> : <><Icon name="card" /> Subscribe to Pro</>}
          </button>
        </div>
      )}

      {isPaidUser && hasStripeCustomer && usageStats && onRenew &&
        usageStats.period_end.getTime() > Date.now() &&
        (usageStats.requests_used >= usageStats.requests_limit || usageStats.audio_seconds_used >= usageStats.audio_seconds_limit) &&
        (cancelling ? <p>Resume your subscription in Manage Subscription before renewing early.</p>
          : audioActive ? <p>Stop listening before renewing early.</p>
          : <Renewal key={usageStats.period_start.getTime()} stats={usageStats} renew={onRenew} />)}

      {(isPaidUser || pastDue) && hasStripeCustomer && (
        <div className="manage-subscription">
          <button
            className="action-btn secondary"
            style={{ width: '100%' }}
            onClick={onManageSubscription}
          >
            <Icon name="copy" /> Manage Subscription
          </button>
        </div>
      )}

      <div className="sign-out-section">
        <button
          className="action-btn secondary"
          onClick={onSignOut}
          style={{ width: '100%', marginTop: '20px' }}
        >
          <Icon name="exit" /> Sign Out
        </button>
      </div>
    </>
  );
}
