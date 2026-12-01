import { invoke } from '@tauri-apps/api/core';

export interface Announcement {
  id: string;
  title: string;
  message: string; // HTML content
}

interface Props {
  announcement: Announcement | null;
  showAnnouncement: boolean;
  onDismiss: () => void;
}

export default function AnnouncementCard({ announcement, showAnnouncement, onDismiss }: Props) {
  if (!(announcement && showAnnouncement)) return null;
  return (
    <div className="info-banner announcement">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <div style={{ flex: 1 }}>
          <h3 style={{ margin: '0 0 8px 0', fontSize: '16px', fontWeight: '600' }}>
            {announcement.title}
          </h3>
          <div 
            style={{ fontSize: '14px', lineHeight: '1.5' }}
            dangerouslySetInnerHTML={{ __html: announcement.message }}
            onClick={async (e) => {
              // Intercept clicks on links to open in system browser
              const target = e.target as HTMLElement;
              if (target.tagName === 'A') {
                e.preventDefault();
                const href = target.getAttribute('href');
                if (href) {
                  try {
                    await invoke('open_external_url', { url: href });
                  } catch (err) {
                    console.error('[Announcement] Failed to open link:', err);
                    // Fallback to window.open
                    window.open(href, '_blank');
                  }
                }
              }
            }}
          />
        </div>
        <button 
          onClick={onDismiss}
          style={{
            background: 'transparent',
            border: 'none',
            fontSize: '20px',
            cursor: 'pointer',
            padding: '0 0 0 12px',
            opacity: 0.6,
            lineHeight: '1',
          }}
          title="Dismiss"
        >
          ×
        </button>
      </div>
    </div>
  );
}
