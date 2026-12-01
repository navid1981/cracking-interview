interface Props {
  onClose: () => void;
}

/** Shown when a non-audio source is used while the Verbal Interview (Audio) prompt is active. */
export default function AudioPromptWarningDialog({ onClose }: Props) {
  return (
    <div className="dialog-overlay" onClick={onClose}>
      <div className="dialog-box" onClick={(e) => e.stopPropagation()}>
        <h3>⚠️ Audio Prompt Selected</h3>
        <p>
          You have selected a non-audio input source, but the "Verbal Interview (Audio)" prompt is currently active.
        </p>
        <p>
          Please change your prompt in the <strong>Settings → Prompts</strong> tab to match your input source.
        </p>
        <div className="dialog-actions">
          <button onClick={onClose} className="dialog-btn confirm">
            OK
          </button>
        </div>
      </div>
    </div>
  );
}
