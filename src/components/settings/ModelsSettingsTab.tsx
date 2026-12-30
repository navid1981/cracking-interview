import Icon from '../Icon';
import { allowsAllDomains, type ModelConfig } from '../../services/modelConfig';

interface Props {
  isPaidUser: boolean;
  modelConfig: ModelConfig | null;
  selectedModel: string;
  onSelectedModelChange: (modelId: string) => void;
  /** The saved Gemini API key (aiConfig.gemini_api_key). */
  savedKey: string | undefined;
  usingByoKey: boolean;
  freeCallsUsed: number;
  freeCallLimit: number | undefined;
  freeCallLimitLabel: number | string;
  freeCallsExhausted: boolean;
  freeSitesRestricted: boolean;
  proRequestLimitLabel: number | string;
  byoKeyDraft: string;
  byoKeyError: string;
  byoKeyVerifying: boolean;
  /** Typing in the key box; the parent also clears the error. */
  onByoKeyDraftChange: (value: string) => void;
  onSaveByoKey: () => void;
  onRemoveByoKey: () => void;
  onOpenKeyPage: () => void;
  isSubscribing: boolean;
  onSubscribe: () => void;
}

export default function ModelsSettingsTab({
  isPaidUser, modelConfig, selectedModel, onSelectedModelChange, savedKey, usingByoKey,
  freeCallsUsed, freeCallLimit, freeCallLimitLabel, freeCallsExhausted, freeSitesRestricted,
  proRequestLimitLabel, byoKeyDraft, byoKeyError, byoKeyVerifying, onByoKeyDraftChange,
  onSaveByoKey, onRemoveByoKey, onOpenKeyPage, isSubscribing, onSubscribe,
}: Props) {
  return (
    <>
      <div className="form-group">
        <label>AI Model:</label>
        {isPaidUser ? (
          <select 
            value={selectedModel}
            onChange={(e) => onSelectedModelChange(e.target.value)}
            className="input-field"
            disabled={!modelConfig}
          >
            {!modelConfig && <option value="">Loading models…</option>}
            {modelConfig?.pro_models.map(model => (
              <option key={model.id} value={model.id}>
                {model.name} ({model.provider})
              </option>
            ))}
          </select>
        ) : (
          <div className="input-field" style={{ backgroundColor: 'var(--input-disabled-bg)', cursor: 'not-allowed' }}>
            {!modelConfig
              ? 'Loading models…'
              : usingByoKey
                ? `${modelConfig.byo_model.name} (${modelConfig.byo_model.provider}) - Your API Key`
                : `${modelConfig.free_model.name} (${modelConfig.free_model.provider}) - Free Tier`}
          </div>
        )}
      </div>

      {/* BYO API Key section - always shown for free users */}
      {!isPaidUser && (
        <div className="form-group" style={{ marginTop: '16px', padding: '16px', backgroundColor: 'var(--stepper-active-bg)', borderRadius: '8px', border: '1px solid var(--primary-blue)' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px', color: 'var(--primary-blue)', fontWeight: 600 }}>
            <Icon name="key" /> Bring Your Own API Key
            {savedKey && <span style={{ color: 'var(--success-text)', fontSize: '12px' }}><Icon name="check" /> Active</span>}
          </label>
          <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '12px' }}>
            {freeCallsExhausted
              ? <>Your {freeCallLimitLabel} free tries are used. Add your own Gemini API key to continue using AI{freeSitesRestricted ? ' (with same domain restrictions)' : ''}.</>
              : savedKey
                ? 'A saved Gemini API key is used instead of your free tries (nothing is counted against them). Remove it to use your free tries again.'
                : 'Optional: add your own Gemini API key to use AI with your own quota. While a key is saved, your free tries are not used.'}
          </p>
          <div style={{ display: 'flex', gap: '8px', marginBottom: '8px' }}>
            <input
              type="password"
              value={byoKeyDraft}
              onChange={(e) => onByoKeyDraftChange(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onSaveByoKey(); } }}
              placeholder={savedKey
                ? `Saved key ••••${savedKey.slice(-4)} · paste a new key to replace`
                : 'Paste your Gemini API key'}
              className="input-field"
              style={{ flex: 1, margin: 0 }}
              disabled={byoKeyVerifying}
            />
            <button
              className="action-btn primary"
              onClick={onSaveByoKey}
              disabled={!byoKeyDraft.trim() || byoKeyVerifying}
              style={{ whiteSpace: 'nowrap' }}
            >
              {byoKeyVerifying ? <><Icon name="clock" /> Verifying…</> : 'Save & Verify'}
            </button>
            {savedKey && !byoKeyDraft && (
              <button
                className="action-btn"
                onClick={onRemoveByoKey}
                disabled={byoKeyVerifying}
                style={{ whiteSpace: 'nowrap' }}
              >
                Remove
              </button>
            )}
          </div>
          {byoKeyError && (
            <p style={{ fontSize: '12px', color: 'var(--ph-red)', margin: '0 0 8px 0', whiteSpace: 'pre-wrap' }}>
              {byoKeyError}
            </p>
          )}
          <button 
            onClick={onOpenKeyPage}
            style={{ 
              background: 'none', 
              border: 'none', 
              padding: 0, 
              fontSize: '12px', 
              color: 'var(--primary-blue)',
              cursor: 'pointer',
              textDecoration: 'underline'
            }}
          >
            <Icon name="link" /> Get a free API key from Google AI Studio
          </button>
          {savedKey && (
            <p style={{ fontSize: '11px', color: 'var(--success-text)', marginTop: '8px' }}>
              <Icon name="check" /> Using {modelConfig?.byo_model.name ?? 'the free-tier model'} with your own key.{freeSitesRestricted ? ' Domain restrictions still apply.' : ''}
            </p>
          )}
        </div>
      )}

      {!isPaidUser && (
        <div className="info-note" style={{ marginTop: '16px' }}>
          <h4 style={{ marginBottom: '8px' }}><Icon name="lock" /> Free Tier Limitations</h4>
          <ul style={{ fontSize: '13px', margin: 0, paddingLeft: '20px' }}>
            {modelConfig && (
              <li>{usingByoKey
                ? `${modelConfig.byo_model.name} (with your API key)`
                : `${modelConfig.free_model.name} model only`}</li>
            )}
            {freeCallLimit !== undefined && (
              <li>{freeCallsExhausted
                ? (savedKey ? 'Unlimited with your API key' : `${freeCallLimit} lifetime AI requests + Your own Gemini API key`)
                : `${freeCallLimit - freeCallsUsed} of ${freeCallLimit} free requests remaining`}</li>
            )}
            <li>No live audio capture for verbal interview</li>
            {modelConfig && !allowsAllDomains(modelConfig) && (
              <li>Only works on: {modelConfig.free_allowed_domains.join(', ')}</li>
            )}
          </ul>
          <button 
            className="action-btn primary"
            style={{ marginTop: '12px', width: '100%' }}
            onClick={onSubscribe}
            disabled={isSubscribing}
          >
            {isSubscribing ? <><Icon name="clock" /> Loading...</> : <><Icon name="spark" /> Upgrade to Pro</>}
          </button>
        </div>
      )}

      {isPaidUser && (
        <div className="info-note" style={{ marginTop: '16px' }}>
          <h4 style={{ marginBottom: '8px' }}><Icon name="spark" /> Pro Features</h4>
          <ul style={{ fontSize: '13px', margin: 0, paddingLeft: '20px' }}>
            <li>Stealth Mode (hidden hotkeys and window)</li>
            <li>{modelConfig ? `All ${modelConfig.pro_models.length} premium AI models` : 'All premium AI models'}</li>
            <li>{proRequestLimitLabel} requests per month</li>
            <li>Audio input with transcription</li>
          </ul>
        </div>
      )}
    </>
  );
}
