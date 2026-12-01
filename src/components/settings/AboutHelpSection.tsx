import { SUPPORT_EMAIL } from '../../services/appLinks';

interface Props {
  version: string;
  onCheckUpdates: () => void;
  onOpenGuide: () => void;
  onContactSupport: () => void;
}

export default function AboutHelpSection({ version, onCheckUpdates, onOpenGuide, onContactSupport }: Props) {
  return (
    <div className="app-settings-group">
      <div className="app-settings-label">About &amp; Help</div>
      <div className="app-settings-desc">
        CrackingInterview · Version {version}
        <br />
        Support: {SUPPORT_EMAIL}
      </div>
      <div className="stealth-actions">
        <button type="button" className="stealth-btn" onClick={onCheckUpdates}>Check for Updates</button>
        <button type="button" className="stealth-btn" onClick={onOpenGuide}>Guide</button>
        <button type="button" className="stealth-btn" onClick={onContactSupport}>Contact Support</button>
      </div>
    </div>
  );
}
