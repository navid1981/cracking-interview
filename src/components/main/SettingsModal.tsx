import Icon from '../Icon';
import type { ReactNode } from 'react';

export type SettingsTab = 'account' | 'models' | 'prompts' | 'hotkeys' | 'app';

interface Props {
  tab: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
  onClose: () => void;
  /** The active tab's content. */
  children: ReactNode;
}

/** Settings overlay: header, tab buttons and the active tab's body. */
export default function SettingsModal({ tab, onTabChange, onClose, children }: Props) {
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content settings-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2><Icon name="settings" /> Settings</h2>
          <button onClick={onClose} className="close-btn" aria-label="Close settings"><Icon name="close" /></button>
        </div>

        <div className="settings-tabs">
          <button 
            className={`tab-btn ${tab === 'account' ? 'active' : ''}`}
            onClick={() => onTabChange('account')}
          >
            <Icon name="user" /> Account
          </button>
          <button 
            className={`tab-btn ${tab === 'models' ? 'active' : ''}`}
            onClick={() => onTabChange('models')}
          >
            <Icon name="bot" /> AI Models
          </button>
          <button 
            className={`tab-btn ${tab === 'prompts' ? 'active' : ''}`}
            onClick={() => onTabChange('prompts')}
          >
            <Icon name="file" /> Prompts
          </button>
          <button 
            className={`tab-btn ${tab === 'hotkeys' ? 'active' : ''}`}
            onClick={() => onTabChange('hotkeys')}
          >
            <Icon name="keyboard" /> HotKeys
          </button>
          <button 
            className={`tab-btn ${tab === 'app' ? 'active' : ''}`}
            onClick={() => onTabChange('app')}
          >
            <Icon name="display" /> App
          </button>
        </div>

        <div className="modal-body">
          {children}
        </div>
      </div>
    </div>
  );
}
