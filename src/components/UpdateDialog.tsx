import type { UpdateState } from '../services/updateCheck';

interface Props {
  state: UpdateState;
  onDownload: (url: string) => void;
  onClose: () => void;
}

/** Result of "Check for Updates" (menu or Settings → App → About & Help). */
export default function UpdateDialog({ state, onDownload, onClose }: Props) {
  return (
    <div className="dialog-overlay" onClick={onClose}>
      <div className="dialog-box" role="dialog" aria-label="Check for Updates" onClick={(e) => e.stopPropagation()}>
        {state.status === 'checking' && <p>Checking for updates…</p>}
        {state.status === 'up_to_date' && (
          <>
            <h3>You're up to date</h3>
            <p>CrackingInterview {state.current} is the latest version.</p>
          </>
        )}
        {state.status === 'available' && (
          <>
            <h3>Version {state.latest} is available</h3>
            <p>You have version {state.current}.</p>
          </>
        )}
        {state.status === 'error' && <p>{state.message}</p>}
        <div className="dialog-actions">
          {state.status === 'available' && (
            <button className="dialog-btn confirm" onClick={() => onDownload(state.downloadUrl)}>
              Download
            </button>
          )}
          <button className="dialog-btn" onClick={onClose}>
            {state.status === 'available' ? 'Later' : 'OK'}
          </button>
        </div>
      </div>
    </div>
  );
}
