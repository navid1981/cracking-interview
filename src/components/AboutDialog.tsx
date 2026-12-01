import { SUPPORT_EMAIL } from '../services/appLinks';
import './AboutDialog.css';

interface Props {
  version: string;
  /** Opened from "Contact Support": the support block is highlighted. */
  highlightSupport: boolean;
  /** The email address was just copied. */
  copied: boolean;
  onCopyEmail: () => void;
  onOpenEmail: () => void;
  onOpenGuide: () => void;
  onOpenWebsite: () => void;
  onClose: () => void;
}

/**
 * In-app About & Support. Drawn inside the app window (which floats above other windows),
 * so it is always visible — unlike the native About panel, which opens underneath.
 * Copy works even when no email app handles mailto links.
 */
export default function AboutDialog({
  version, highlightSupport, copied, onCopyEmail, onOpenEmail, onOpenGuide, onOpenWebsite, onClose,
}: Props) {
  return (
    <div className="dialog-overlay" onClick={onClose}>
      <div className="dialog-box about-dialog" role="dialog" aria-label="About CrackingInterview" onClick={(e) => e.stopPropagation()}>
        <div className="about-header">
          <img src="/icon.png" alt="" className="about-icon" />
          <div>
            <h3>CrackingInterview</h3>
            <p className="about-version">Version {version}</p>
          </div>
        </div>
        <p className="about-links">
          <button type="button" className="about-link" onClick={onOpenWebsite}>crackinginterview.org</button>
          {' · '}
          <button type="button" className="about-link" onClick={onOpenGuide}>Guide</button>
        </p>
        <div className={`about-support${highlightSupport ? ' is-highlighted' : ''}`}>
          <div className="about-support-label">Contact Support</div>
          <div className="about-support-row">
            <code className="about-email">{SUPPORT_EMAIL}</code>
            <button type="button" className="dialog-btn cancel" onClick={onCopyEmail}>{copied ? 'Copied' : 'Copy'}</button>
          </div>
          <button type="button" className="about-link" onClick={onOpenEmail}>Open email app</button>
        </div>
        <div className="dialog-actions">
          <button className="dialog-btn confirm" onClick={onClose}>OK</button>
        </div>
      </div>
    </div>
  );
}
