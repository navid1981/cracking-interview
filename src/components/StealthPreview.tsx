import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import './StealthPreview.css';

export function Shield() {
  return (
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M12 2 3.5 5.5V11c0 5 4 9 8.5 11 4.5-2 8.5-6 8.5-11V5.5Z" />
      <path d="m8 11 3 3 5-5" />
    </svg>
  );
}

interface Props {
  isPro: boolean;
  enabled: boolean;
  onClose: () => void;
  onUpgrade: () => void;
}

type Frame = {
  image: string;
  bounds: [number, number, number, number];
  rect: [number, number, number, number];
  overlay: 'mask' | 'example' | 'none';
};

function LiveDisplay({ frame }: { frame: Frame }) {
  const [left, top, width, height] = frame.rect;
  const [x, y, w, h] = frame.bounds;
  const pointer = useRef<SVGSVGElement>(null);
  useEffect(() => {
    let stopped = false;
    let animation = 0;
    async function track() {
      const point = await invoke<[number, number] | null>('preview_pointer').catch(() => null);
      const cursor = pointer.current;
      if (stopped || !cursor) return;
      const px = point ? (point[0] - x) / w : -1;
      const py = point ? (point[1] - y) / h : -1;
      const visible = px >= 0 && px < 1 && py >= 0 && py < 1;
      cursor.style.visibility = visible ? 'visible' : 'hidden';
      if (visible) {
        cursor.style.left = `${px * 100}%`;
        cursor.style.top = `${py * 100}%`;
      }
      animation = requestAnimationFrame(track);
    }
    void track();
    return () => { stopped = true; cancelAnimationFrame(animation); };
  }, [x, y, w, h]);
  return (
    <div className="preview-frame" style={{ aspectRatio: `${w}/${h}`, width: `min(100%, ${52 * w / h}vh)` }}>
      <img src={frame.image} alt="Live capture of this display" draggable={false} />
      {frame.overlay !== 'none' && (
        <div className={`preview-overlay ${frame.overlay}`} style={{
          left: `${left * 100}%`, top: `${top * 100}%`, width: `${width * 100}%`, height: `${height * 100}%`,
        }}>
          {frame.overlay === 'example' ? <><Shield />CrackingInterview<img src={frame.image} alt="" /></> : 'Excluded'}
        </div>
      )}
      <svg ref={pointer} className="preview-pointer" aria-hidden="true" viewBox="0 0 18 24"
        style={{ width: `${1600 / w}%` }}>
        <path fill="#111" stroke="white" strokeWidth="1.6" d="M1 1 16 14H9L13 21 9 23 5 15 1 19Z" />
      </svg>
    </div>
  );
}

export default function StealthPreview({ isPro, enabled, onClose, onUpgrade }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [visible, setVisible] = useState(!document.hidden);
  const [exclude, setExclude] = useState(enabled);
  const [frame, setFrame] = useState<Frame | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    function checkVisibility() {
      setVisible(!document.hidden);
      if (document.hidden) setFrame(null);
    }
    document.addEventListener('visibilitychange', checkVisibility);
    return () => {
      document.removeEventListener('visibilitychange', checkVisibility);
      element.close();
    };
  }, []);

  useEffect(() => {
    if (!visible || error) return;
    let stopped = false;
    let timer: number | undefined;
    async function refresh() {
      try {
        const image = await invoke<Frame>('capture_preview_frame', { exclude });
        if (stopped) return;
        setFrame(image);
        // Wait for each frame before scheduling another, even on slow displays.
        timer = window.setTimeout(refresh, 200);
      } catch (reason) {
        if (stopped) return;
        setFrame(null);
        setError(typeof reason === 'string' ? reason : 'Cannot capture this display. Check screen recording permissions.');
      }
    }
    void refresh();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [visible, exclude, error]);

  return (
    <dialog ref={dialog} className="stealth-demo" aria-labelledby="demo-title" onCancel={onClose}>
      <div className="demo-row">
        <Shield /><h2 id="demo-title">Test Stealth Mode</h2>
        <button type="button" aria-label="Close preview" onClick={onClose}>×</button>
      </div>
      <p>Live preview of this display. Frames stay on your device and aren’t saved.</p>
      <div className="preview-display">
        {frame ? <LiveDisplay frame={frame} /> :
          error ? <span role="alert">{error}</span> :
          <span role="status">Capturing display…</span>}
      </div>
      <div className="demo-row">
        <label className="toggle-switch">
          <input type="checkbox" role="switch" aria-label="Preview Stealth Mode" checked={exclude}
            onChange={e => { setFrame(null); setExclude(e.target.checked); }} />
          <span className="toggle-switch-slider" />
        </label>
        <strong>Test: {exclude ? 'On' : 'Off'}</strong>
        {error && <button type="button" className="demo-action" onClick={() => setError('')}>Retry preview</button>}
      </div>
      <p role="status">
        {frame?.overlay === 'example' ? 'An example window illustrates Off without exposing your protected window. ' :
          frame?.overlay === 'mask' ? 'A mask illustrates the excluded area. ' :
          frame && exclude !== enabled ? 'Showing the desktop behind this window. ' : ''}
        Preview only. Your saved setting stays {enabled ? 'on' : 'off'}.
      </p>
      <div className="preview-features">
        <strong>With Stealth Mode enabled</strong>
        <p><b>Screen sharing</b> · Excludes this window from supported captures. Sharing apps can differ.</p>
        <p><b>Hidden hotkeys</b> · Limits which other apps receive your shortcuts.</p>
        <p><b>Dock / Taskbar</b> · Hides the app icon on macOS and Windows. Restart on macOS.</p>
        <p><b>Focus protection</b> · Keeps your browser focused when showing the window by shortcut.</p>
      </div>
      {!isPro && <div className="demo-row">
        <button type="button" className="demo-action" onClick={onUpgrade}>Upgrade to Pro</button>
      </div>}
    </dialog>
  );
}
