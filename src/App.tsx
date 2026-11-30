import { useState, useEffect, useRef, useMemo } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import AIResponseDisplay from './components/AIResponseDisplay';
import LiveTranscript from './components/LiveTranscript';
import TabDropdown from './components/TabDropdown';
import PromptEditor from './components/PromptEditor';
import PromptListView from './components/PromptListView';
import PromptBuilderDialog from './components/PromptBuilderDialog';
import { createProxyTransport, createDirectTransport, BuilderTransport } from './services/promptBuilder';
import { costNotice as builderCostNotice, notesForPrompt } from './services/newPromptRules';
import VariablesManager from './components/VariablesManager';
import { ensureSeeded, getVariables, getChosenValues, setChosenValue, effectiveValues } from './services/variables';
import DocumentManager, { DocumentPlaceholder } from './components/DocumentManager';
import AuthScreen from './components/AuthScreen';
import SetupChecklist from './components/SetupChecklist';
import { useSetupStatus } from './hooks/useSetupStatus';
import { useKeyboardInputMode } from './hooks/useKeyboardInputMode';
import { scheduleSessionSnapshot, fetchRestoredSessionSnapshot } from './services/recoveryState';
import { startPromptStateSync } from './services/promptStateSync';
import AppSettingsTab from './components/settings/AppSettingsTab';
import HotkeysSettingsTab from './components/settings/HotkeysSettingsTab';
import HotkeyKeys from './components/HotkeyKeys';
import ModeHelp from './components/ModeHelp';
import { getMessageActions, MESSAGE_ACTION_LABELS, MessageActionKind } from './services/messageActions';
import { HotkeysConfig, formatHotkey } from './services/hotkeys';
import { TabExtraction, MAX_QUESTION_IMAGES, needsTabScreenshot, isWhiteboard } from './services/tabExtraction';
import { buildPrompt, PromptTemplate, getAllTemplates, getTemplateLabel, getConversationPrompts, normalizeTemplateId, StoredDocPlaceholder } from './services/prompts';
import { 
  onAuthStateChange, 
  getUserSubscription, 
  getUsageStats,
  createCheckoutSession,
  logAudioUsage,
  signOut as supabaseSignOut,
  UserSubscription,
  UsageStats,
  EDGE_FUNCTION_URL,
  SUPABASE_API_KEY,
} from './services/supabase';
import { ModelConfig, loadCachedModels, fetchRemoteModelConfig, allowsAllDomains, isFreeTierUrlAllowed } from './services/modelConfig';
import type { User, Session } from '@supabase/supabase-js';
import packageJson from '../package.json';
import './App.css';

interface ChromeTab {
  id: string;
  url: string;
  title: string;
  tab_type: string;
  thumbnail?: string; // Base64 data URL
  window_id?: number; // Chrome window this tab is the active tab of
  visible?: boolean;  // false = window minimized/hidden (last known active tab)
}

interface DisplayInfo {
  id: string;
  name: string;
  width: number;
  height: number;
  is_main: boolean;
  thumbnail?: string;
}

interface AudioSource {
  id: string;
  name: string;
  source_type: 'audio';
  thumbnail?: string;
}

type InputSource = ChromeTab | DisplayInfo | AudioSource;

function isDisplay(source: InputSource): source is DisplayInfo {
  return 'width' in source && 'height' in source;
}

function isChromeTab(source: InputSource): source is ChromeTab {
  return 'url' in source && !isDisplay(source);
}

function decodeHtmlEntities(text: string): string {
  const div = document.createElement('div');
  div.innerHTML = text;
  return div.textContent || div.innerText || text;
}

function isAudio(source: InputSource): source is AudioSource {
  return (source as any).source_type === 'audio';
}

/** Default input source: the main display, then any display, then whatever is first. */
function pickDefaultSource(sources: InputSource[]): InputSource | null {
  const displays = sources.filter(isDisplay);
  return displays.find(d => d.is_main) ?? displays[0] ?? sources[0] ?? null;
}

const CHROME_HIDDEN_MESSAGE = '❌ Chrome window is minimized or hidden. Bring it back on screen and try again.';

/**
 * The selected Chrome tab, replaced by its window's current active tab. Returns `undefined`
 * when the window is gone (caller falls back to the default source).
 */
function activeTabForSelection(selected: ChromeTab, activeTabs: ChromeTab[]): ChromeTab | undefined {
  return activeTabs.find(t => t.id === selected.id)
    ?? (selected.window_id !== undefined ? activeTabs.find(t => t.window_id === selected.window_id) : undefined);
}

// Matches the "requires pro subscription" rule in messageActions, which adds the Upgrade button.
const AUDIO_PRO_MESSAGE = '⚠️ Audio input requires Pro subscription.';

interface AIConfig {
  selected_model: string;
  gemini_api_key?: string;  // BYO API key for free users who exhausted tries
}

interface Announcement {
  id: string;
  title: string;
  message: string; // HTML content
}

function App() {
  useKeyboardInputMode();

  // ========== AUTH STATE ==========
  const [authUser, setAuthUser] = useState<User | null>(null);
  const authUserIdRef = useRef<string | null>(null);
  authUserIdRef.current = authUser?.id ?? null;
  const [_authSession, setAuthSession] = useState<Session | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [subscription, setSubscription] = useState<UserSubscription | null>(null);
  const subscriptionRef = useRef<UserSubscription | null>(null);
  const [usageStats, setUsageStats] = useState<UsageStats | null>(null);
  const [isSubscribing, setIsSubscribing] = useState(false);
  const [announcement, setAnnouncement] = useState<Announcement | null>(null);
  const [showAnnouncement, setShowAnnouncement] = useState(true);
  const announcementDismissedRef = useRef(false);
  const [showAudioPromptWarning, setShowAudioPromptWarning] = useState(false);
  const [modelConfig, setModelConfig] = useState<ModelConfig | null>(loadCachedModels);
  const modelConfigRef = useRef<ModelConfig | null>(modelConfig);
  useEffect(() => { modelConfigRef.current = modelConfig; }, [modelConfig]);

  // ========== APP STATE ==========
  const [, setCdpStatus] = useState('🔴 Chrome Not Running');
  const [cdpReady, setCdpReady] = useState(false);
  // "user" | "app" | "none"
  const [chromeConnectionMode, setChromeConnectionMode] = useState<'user' | 'app' | 'none'>('none');
  const [allSources, setAllSources] = useState<InputSource[]>([]);
  const allSourcesRef = useRef<InputSource[]>([]);
  const [selectedTab, setSelectedTab] = useState<InputSource | null>(null);
  const [aiResponse, setAiResponse] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isOpeningChrome, setIsOpeningChrome] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [message, setMessage] = useState('');
  // Solve progress stepper: tracks which phase we're in
  const [solvePhase, setSolvePhase] = useState<'idle' | 'extract' | 'screenshot' | 'capture' | 'audio' | 'asking' | 'error'>('idle');
  const [solveFlowType, setSolveFlowType] = useState<'text' | 'screenshot' | 'audio' | null>(null);
  
  const [selectedTemplate, setSelectedTemplate] = useState<string>(() => {
    // A saved id of a removed template (code_review) becomes the default; store the fixed value.
    const stored = localStorage.getItem('prompt_template');
    const initial = normalizeTemplateId(stored);
    if (stored !== null && stored !== initial) localStorage.setItem('prompt_template', initial);
    return initial;
  });
  
  const [aiConfig, setAiConfig] = useState<AIConfig>(() => {
    const storedModel = localStorage.getItem('ai_model');
    const cached = loadCachedModels();
    
    // Reset if stored model is no longer in the available list
    if (storedModel && (!cached || !cached.pro_models.some(m => m.id === storedModel))) {
      localStorage.removeItem('ai_model');
    }
    
    return {
      selected_model: localStorage.getItem('ai_model') || cached?.default_pro_model || '',
      gemini_api_key: localStorage.getItem('gemini_api_key') || undefined,
    };
  });

  // Persist AI config so it survives app restarts.
  useEffect(() => {
    try {
      localStorage.setItem('ai_model', aiConfig.selected_model);
      if (aiConfig.gemini_api_key) {
        localStorage.setItem('gemini_api_key', aiConfig.gemini_api_key);
      } else {
        localStorage.removeItem('gemini_api_key');
      }
    } catch (e) {
      // Silent fail - non-critical
    }
  }, [aiConfig.selected_model, aiConfig.gemini_api_key]);

  // The BYO key is only stored in aiConfig (and shown as Active) after Google accepts it.
  const [byoKeyDraft, setByoKeyDraft] = useState('');
  const [byoKeyVerifying, setByoKeyVerifying] = useState(false);
  const [byoKeyError, setByoKeyError] = useState('');

  const handleSaveByoKey = async () => {
    const key = byoKeyDraft.trim();
    if (!key || byoKeyVerifying) return;
    setByoKeyError('');
    const models = await ensureModelConfig();
    if (!models) {
      setByoKeyError('❌ Could not load AI models from the server. Check your connection and try again.');
      return;
    }
    setByoKeyVerifying(true);
    try {
      await invoke('validate_gemini_key', { apiKey: key, model: models.byo_model.id });
      setAiConfig(prev => ({ ...prev, gemini_api_key: key }));
      setByoKeyDraft('');
    } catch (e) {
      setByoKeyError(String(e));
    } finally {
      setByoKeyVerifying(false);
    }
  };

  const handleRemoveByoKey = () => {
    setAiConfig(prev => ({ ...prev, gemini_api_key: undefined }));
    setByoKeyDraft('');
    setByoKeyError('');
  };
  
  const [showSettings, setShowSettings] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'account' | 'models' | 'prompts' | 'hotkeys' | 'app'>('models');
  const [runtimePlatform, setRuntimePlatform] = useState<'macos' | 'windows' | 'linux' | 'unknown'>('unknown');
  const [useScreenshot, setUseScreenshot] = useState(
    localStorage.getItem('use_screenshot') === 'true'
  );

  // Persist input mode (text vs screenshot) so it survives restarts.
  useEffect(() => {
    try {
      localStorage.setItem('use_screenshot', useScreenshot ? 'true' : 'false');
    } catch (e) {
      // Silent fail - non-critical
    }
  }, [useScreenshot]);

  // ========== DOCUMENT PLACEHOLDERS STATE ==========
  const [showDocumentManager, setShowDocumentManager] = useState(false);
  const [documentPlaceholders, setDocumentPlaceholders] = useState<DocumentPlaceholder[]>([]);

  // ========== PROMPT VARIABLES STATE ==========
  const [showVariablesManager, setShowVariablesManager] = useState(false);
  // Seeds LANGUAGE on first run; the initializer runs before any child first reads variables.
  const [variablesVersion, setVariablesVersion] = useState(() => { ensureSeeded(); return 0; });
  // Code-highlight language follows the effective LANGUAGE variable (default java).
  const codeLanguage = useMemo(
    () => (effectiveValues(getVariables(), getChosenValues()).LANGUAGE ?? 'java').toLowerCase(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [variablesVersion],
  );

  // ========== APP SETTINGS STATE ==========
  const [windowOpacity, setWindowOpacity] = useState<number>(() => {
    const saved = localStorage.getItem('window_opacity');
    return saved ? parseFloat(saved) : 1.0;
  });
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    return (localStorage.getItem('app_theme') as 'light' | 'dark') || 'light';
  });
  const [stealthMode, setStealthMode] = useState<boolean>(() => {
    const saved = localStorage.getItem('stealth_mode');
    return saved !== null ? saved === 'true' : true;
  });

  // Apply saved app preferences on startup & restore snapshot if respawned with --restore-session
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    invoke('set_window_opacity', { opacity: windowOpacity }).catch(() => {});
    fetchRestoredSessionSnapshot().then((snap) => {
      if (!snap) return;
      if (snap.active_template_id) {
        setSelectedTemplate(normalizeTemplateId(snap.active_template_id));
      }
      if (snap.programming_language) {
        const lang = getVariables().find((v) => v.name === 'LANGUAGE');
        // Snapshots store the lowercased value; match case-insensitively to the real value.
        const wanted = snap.programming_language.toLowerCase();
        const match = lang?.values.find((x) => x.toLowerCase() === wanted);
        const current = effectiveValues(getVariables(), getChosenValues()).LANGUAGE;
        if (match && match !== current) {
          setChosenValue('LANGUAGE', match);
          setVariablesVersion((v) => v + 1);
        }
      }
      if (snap.active_mode) {
        setUseScreenshot(snap.active_mode === 'screenshot');
      }
      if (snap.selected_model) {
        setAiConfig((prev) => ({ ...prev, selected_model: snap.selected_model! }));
      }
      if (snap.last_response_markdown) {
        setAiResponse(snap.last_response_markdown);
      }
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep prompt selection/definitions in sync with the desktop worker via
  // the shared backend prompt-state file (localStorage is per-WebView2
  // profile, and the worker deliberately runs an isolated profile).
  useEffect(() => startPromptStateSync({
    onInitialSync: () => setVariablesVersion((v) => v + 1),
    onRemoteChange: (bundle) => {
      if (bundle.selectedTemplateId) {
        const remote = normalizeTemplateId(bundle.selectedTemplateId);
        setSelectedTemplate((prev) => (prev === remote ? prev : remote));
      }
      setPromptSyncVersion((v) => v + 1);
      setVariablesVersion((v) => v + 1);
    },
  }), []);

  // Debounced non-sensitive session checkpoint for guardian/desktop recovery
  useEffect(() => {
    scheduleSessionSnapshot({
      stealthEnabled: stealthMode,
      selectedModel: aiConfig.selected_model,
      activeTemplateId: selectedTemplate,
      programmingLanguage: codeLanguage,
      useScreenshot,
      lastResponseMarkdown: aiResponse,
    });
  }, [stealthMode, aiConfig.selected_model, selectedTemplate, codeLanguage, useScreenshot, aiResponse]);

  const isPro = subscription?.subscription_status === 'active' || subscription?.subscription_status === 'cancelling';

  // Ensure Stealth Mode is strictly disabled and unswitchable for non-Pro users.
  // For Pro users, default Stealth Mode to ON.
  useEffect(() => {
    if (authLoading) return;

    if (!isPro) {
      if (stealthMode) {
        setStealthMode(false);
        localStorage.setItem('stealth_mode', 'false');
        invoke('set_stealth_mode', { enabled: false }).catch(() => {});
      }
      localStorage.removeItem('pro_stealth_default_applied');
    } else {
      // Pro user: default Stealth Mode switch to ON
      const proDefaultApplied = localStorage.getItem('pro_stealth_default_applied');
      if (!proDefaultApplied) {
        localStorage.setItem('pro_stealth_default_applied', 'true');
        setStealthMode(true);
        localStorage.setItem('stealth_mode', 'true');
        invoke('set_stealth_mode', { enabled: true })
          .then(() => {
            invoke('get_stealth_status')
              .then(status => setStealthStatus(status as any))
              .catch(() => {});
          })
          .catch(() => {});
      }
    }
  }, [authLoading, isPro]);

  const [previousWindowSize, setPreviousWindowSize] = useState<{width: number, height: number} | null>(null);
  const [isRecordingAudio, setIsRecordingAudio] = useState(false);
  const [audioSeconds, setAudioSeconds] = useState(0);
  const audioTimerRef = useRef<number | null>(null);
  const isRecordingAudioRef = useRef(false);
  const audioToggleInFlightRef = useRef(false);
  const lastAudioToggleAtRef = useRef(0);
  // ========== LIVE TRANSCRIPTION STATE ==========
  const [isLiveTranscribing, setIsLiveTranscribing] = useState(false);
  const [liveTranscriptFinal, setLiveTranscriptFinal] = useState('');
  const [liveTranscriptInterim, setLiveTranscriptInterim] = useState('');
  const [conversationHistory, setConversationHistory] = useState<Array<{role: string; content: string}>>([]);
  const conversationHistoryRef = useRef<Array<{role: string; content: string}>>([]);
  const [displayTranscripts, setDisplayTranscripts] = useState<string[]>([]);
  const [silenceCountdown, setSilenceCountdown] = useState<number | null>(null);
  const [interviewLanguage, setInterviewLanguage] = useState(() => localStorage.getItem('interview_language') || 'multi');
  const silenceTimerRef = useRef<number | null>(null);
  const lastTranscriptTimeRef = useRef<number>(0);
  const isLiveTranscribingRef = useRef(false);
  const liveTranscriptFinalRef = useRef('');
  // Set from server config (`audio_session_max_seconds`) and remaining quota when a session starts
  const sessionMaxSecondsRef = useRef(Infinity);
  const audioSecondsRef = useRef(0);

  const [hotkeysDraft, setHotkeysDraft] = useState<HotkeysConfig>({ text: '', screenshot: '', audio_toggle: '', scroll_up: '', scroll_down: '', move_up: '', move_down: '', move_left: '', move_right: '', toggle_visibility: '', quit_app: '', capture_selection: '' });
  // Saved hotkeys (the draft above may hold unsaved edits from the HotKeys tab).
  const [activeHotkeys, setActiveHotkeys] = useState<HotkeysConfig | null>(null);
  const [defaultHotkeys, setDefaultHotkeys] = useState<HotkeysConfig | null>(null); // Platform defaults from Rust
  const [hotkeysStatus, setHotkeysStatus] = useState<string>('');
  const [stealthStatus, setStealthStatus] = useState<{ swallowing_active: boolean; blur_prevention_active: boolean; macos_accessibility_granted: boolean } | null>(null);
  const [adminStatus, setAdminStatus] = useState<{ run_as_admin: boolean; is_elevated: boolean }>({ run_as_admin: false, is_elevated: false });
  const [adminRestartStatus, setAdminRestartStatus] = useState<string>('');
  
  // Prompt editing state
  const [promptEditMode, setPromptEditMode] = useState<'list' | 'edit'>('list');
  // Create with AI: the name being built (dialog open) and the notes to show once the editor opens.
  const [builderPromptName, setBuilderPromptName] = useState<string | null>(null);
  const [aiNotesState, setAiNotesState] = useState<{ id: string; notes: string[] } | null>(null);
  // AI notes never outlive the editor session they were created for.
  useEffect(() => {
    if (promptEditMode === 'list') setAiNotesState(null);
  }, [promptEditMode]);
  const [editingPromptId, setEditingPromptId] = useState<string | null>(null);
  // Bumped whenever the shared prompt state changes in the OTHER process
  // (main GUI <-> desktop worker) so the prompt list remounts with fresh data.
  const [promptSyncVersion, setPromptSyncVersion] = useState(0);
  const solveWithAIRef = useRef<((mode?: 'auto' | 'text' | 'screenshot') => Promise<void>) | null>(null);
  const solveSelectionWithAIRef = useRef<((capturedText: string, reason?: string | null) => Promise<void>) | null>(null);
  const contentScrollRef = useRef<HTMLDivElement | null>(null);
  const previousTemplateRef = useRef<string | null>(null); // Stores template before auto-switching to Audio
  const selectedTemplateRef = useRef(selectedTemplate); // Current prompt for hotkey listeners (avoids stale closures)
  selectedTemplateRef.current = selectedTemplate;

  // ========== AUTH INITIALIZATION ==========
  useEffect(() => {
    // On app start: always clear the session so user lands on Sign In page.
    // "Remember me" only pre-fills credentials — it does NOT auto-login.
    const handleSessionOnStart = () => {
      const SUPABASE_URL = 'https://uudwpcjxbwtszhhcgybj.supabase.co';
      const storageKey = `sb-${SUPABASE_URL.split('//')[1].split('.')[0]}-auth-token`;
      localStorage.removeItem(storageKey);
    };

    handleSessionOnStart();
    setAuthLoading(false);

    // Listen for auth state changes
    // Note: We primarily handle auth in handleAuthSuccess (called from SignInForm)
    // This listener is a backup for token refresh events
    let lastProcessedUserId: string | null = null;
    
    const { data: { subscription: authSubscription } } = onAuthStateChange(async (event, session) => {
      // Only log and process meaningful events, skip duplicates
      if (event === 'SIGNED_IN' && session?.user?.id === lastProcessedUserId) {
        return; // Skip duplicate SIGNED_IN for same user
      }
      
      setAuthSession(session);
      setAuthUser(session?.user || null);
      authUserIdRef.current = session?.user?.id ?? null;
      
      if (session?.user) {
        lastProcessedUserId = session.user.id;
        const sub = await getUserSubscription(session.user.id);
        setSubscription(sub);
        setUsageStats(await loadUsageStats(session.user.id, sub, await ensureModelConfig()));
        
        // Fetch announcement
        await fetchAnnouncement(session.user.email, sub);
      } else {
        lastProcessedUserId = null;
        setBuilderPromptName(null);
        setSubscription(null);
        setUsageStats(null);
      }
    });

    return () => {
      authSubscription.unsubscribe();
    };
  }, []);

  // Usage stats are fetched:
  // 1. On sign in (in handleAuthSuccess and onAuthStateChange)
  // 2. After each AI request (from ai-proxy response)
  // No need for periodic polling - saves Supabase calls

  // Fetch announcement when subscription is loaded (handles both auth paths)
  useEffect(() => {
    if (authUser?.email && subscription) {
      fetchAnnouncement(authUser.email, subscription);
    }
  }, [authUser, subscription]);

  useEffect(() => {
    checkCdpStatus();
    const interval = setInterval(checkCdpStatus, 3000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    // Fetch displays and tabs on mount
    fetchTabs();
  }, []);

  useEffect(() => {
    allSourcesRef.current = allSources;
  }, [allSources]);

  // Refs let the background tab refresh (timer/focus listeners) read current state.
  const selectedTabRef = useRef<InputSource | null>(null);
  const cdpReadyRef = useRef(false);
  const isLoadingRef = useRef(false);
  const quietRefreshInFlightRef = useRef(false);
  // Background tabs often can't be screenshotted; try each tab+URL once instead of every cycle.
  const thumbnailAttemptedRef = useRef<Set<string>>(new Set());
  useEffect(() => { selectedTabRef.current = selectedTab; }, [selectedTab]);
  useEffect(() => { cdpReadyRef.current = cdpReady; }, [cdpReady]);
  useEffect(() => { isLoadingRef.current = isLoading; }, [isLoading]);

  // Background refresh of Chrome tabs: no spinner, keeps the selection (updated in place so its
  // URL/title stay current), and only re-captures thumbnails for new tabs or tabs that navigated.
  const refreshChromeTabsQuietly = async () => {
    if (!cdpReadyRef.current || quietRefreshInFlightRef.current || isLoadingRef.current) return;
    quietRefreshInFlightRef.current = true;
    try {
      const tabs = await Promise.race([
        invoke<ChromeTab[]>('get_active_chrome_tabs', { windowId: null }),
        new Promise<ChromeTab[]>((_, reject) => setTimeout(() => reject('timeout'), 5000)),
      ]);
      const previousTabs = new Map(
        allSourcesRef.current.filter(isChromeTab).map(t => [t.id, t] as const)
      );
      const merged = await Promise.all(tabs.map(async (tab): Promise<ChromeTab> => {
        const previous = previousTabs.get(tab.id);
        if (previous?.thumbnail && previous.url === tab.url) return { ...tab, thumbnail: previous.thumbnail };
        const attemptKey = `${tab.id}|${tab.url}`;
        if (thumbnailAttemptedRef.current.has(attemptKey)) return { ...tab, thumbnail: previous?.thumbnail };
        thumbnailAttemptedRef.current.add(attemptKey);
        try {
          const thumbnail = await Promise.race([
            invoke<string>('get_tab_thumbnail', { tabId: tab.id }),
            new Promise<string>((_, reject) => setTimeout(() => reject('timeout'), 6000)),
          ]);
          return { ...tab, thumbnail };
        } catch {
          return { ...tab, thumbnail: previous?.thumbnail };
        }
      }));

      const changed = merged.length !== previousTabs.size || merged.some(t => {
        const p = previousTabs.get(t.id);
        return !p || p.url !== t.url || p.title !== t.title || p.thumbnail !== t.thumbnail
          || p.visible !== t.visible || p.window_id !== t.window_id;
      });
      if (!changed || !cdpReadyRef.current) return;

      const combined: InputSource[] = [...merged, ...allSourcesRef.current.filter(s => !isChromeTab(s))];
      allSourcesRef.current = combined;
      setAllSources(combined);

      const selected = selectedTabRef.current;
      if (selected && isChromeTab(selected)) {
        const updated = activeTabForSelection(selected, merged);
        if (updated) {
          setSelectedTab(updated);
          if (updated.id !== selected.id || updated.title !== selected.title) {
            const title = decodeHtmlEntities(updated.title?.trim() || updated.url);
            setMessage(prev => prev.startsWith('Selected: ') ? `Selected: ${title}` : prev);
          }
        } else if (combined.length > 0) {
          setSelectedTab(pickDefaultSource(combined));
          setMessage('Selected tab was closed, switched to the default source');
        }
      }
    } catch {
      // Keep the current list on transient CDP errors; the next refresh will retry.
    } finally {
      quietRefreshInFlightRef.current = false;
    }
  };

  useEffect(() => {
    if (!cdpReady) return;
    const onFocus = () => { refreshChromeTabsQuietly(); };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [cdpReady]);

  // Cleanup audio timer on unmount.
  useEffect(() => {
    return () => {
      if (audioTimerRef.current) {
        window.clearInterval(audioTimerRef.current);
        audioTimerRef.current = null;
      }
    };
  }, []);

  // Keep live transcription ref in sync
  useEffect(() => {
    isLiveTranscribingRef.current = isLiveTranscribing;
  }, [isLiveTranscribing]);

  // Listen for Deepgram transcript events from Rust backend
  useEffect(() => {
    let cancelled = false;
    const unsubs: Array<() => void> = [];

    (async () => {
      const u1 = await listen<{ text: string; is_final: boolean }>('live_transcript', (event) => {
        lastTranscriptTimeRef.current = Date.now();
        if (event.payload.is_final) {
          setLiveTranscriptFinal(prev => {
            const updated = prev + (prev ? ' ' : '') + event.payload.text;
            liveTranscriptFinalRef.current = updated;
            return updated;
          });
          setLiveTranscriptInterim('');
        } else {
          setLiveTranscriptInterim(event.payload.text);
        }
      });
      if (cancelled) { u1(); return; }
      unsubs.push(u1);

      const u2 = await listen('live_transcript_utterance_end', () => {
        // Deepgram detected end of utterance — start silence countdown
        lastTranscriptTimeRef.current = Date.now();
      });
      if (cancelled) { u2(); return; }
      unsubs.push(u2);

      const u3 = await listen<string>('live_transcript_error', (event) => {
        setMessage(`❌ Transcription error: ${event.payload}`);
        setIsLiveTranscribing(false);
      });
      if (cancelled) { u3(); return; }
      unsubs.push(u3);
    })();

    return () => {
      cancelled = true;
      unsubs.forEach(u => u());
    };
  }, []);

  // Keep a ref in sync so hotkey-driven toggles don't depend on render timing.
  useEffect(() => {
    isRecordingAudioRef.current = isRecordingAudio;
  }, [isRecordingAudio]);

  // Keep subscription ref in sync for hotkey access to latest subscription state
  useEffect(() => {
    subscriptionRef.current = subscription;
  }, [subscription]);

  // Auto-stop recording when session time limit is reached (server session cap or remaining quota)
  const sessionStopTriggeredRef = useRef(false);
  useEffect(() => {
    if (isLiveTranscribing && audioSeconds >= sessionMaxSecondsRef.current && !sessionStopTriggeredRef.current) {
      sessionStopTriggeredRef.current = true;
      const minutes = Math.round(sessionMaxSecondsRef.current / 60);
      setMessage(`⏱️ Session limit reached (${minutes} min). Stopping listening…`);
      stopLiveTranscription();
    }
  }, [audioSeconds, isLiveTranscribing]);

  const toggleAudioRecording = async () => {
    const now = Date.now();
    if (audioToggleInFlightRef.current) return;
    if (now - lastAudioToggleAtRef.current < 1000) return;

    audioToggleInFlightRef.current = true;
    lastAudioToggleAtRef.current = now;

    const isPro = subscriptionRef.current?.subscription_status === 'active' || subscriptionRef.current?.subscription_status === 'cancelling';
    if (!isPro) {
      setMessage(AUDIO_PRO_MESSAGE);
      audioToggleInFlightRef.current = false;
      return;
    }

    // Start live transcription
    if (!isRecordingAudioRef.current && !isLiveTranscribingRef.current) {
      // Pro only: switch to the Audio prompt when listening actually starts (not on source select)
      if (selectedTemplateRef.current !== PromptTemplate.VerbalInterviewAudio) {
        previousTemplateRef.current = selectedTemplateRef.current;
        setSelectedTemplate(PromptTemplate.VerbalInterviewAudio);
        localStorage.setItem('prompt_template', PromptTemplate.VerbalInterviewAudio);
      }
      try {
        await startLiveTranscription();
        setTimeout(() => { audioToggleInFlightRef.current = false; }, 500);
      } catch (e) {
        setMessage(`❌ Error: ${String(e)}`);
        audioToggleInFlightRef.current = false;
      }
      return;
    }

    // Stop live transcription and send to AI
    try {
      await stopLiveTranscription();
    } catch (e) {
      setMessage(`❌ Error: ${String(e)}`);
    } finally {
      audioToggleInFlightRef.current = false;
    }
  };

  // ========== LIVE TRANSCRIPTION ==========

  const getAccessToken = (): string => {
    const SUPABASE_URL = 'https://uudwpcjxbwtszhhcgybj.supabase.co';
    const storageKey = `sb-${SUPABASE_URL.split('//')[1].split('.')[0]}-auth-token`;
    const stored = localStorage.getItem(storageKey);
    if (!stored) return '';
    try {
      return JSON.parse(stored).access_token || '';
    } catch {
      return '';
    }
  };

  // Create with AI: why it cannot start right now (null = ok).
  const builderBlockedMessage = (): string | null => {
    if (!modelConfig) return 'Models are still loading. Please try again in a moment.';
    const hasByoKey = !isPro && !!aiConfig.gemini_api_key;
    // The direct path also fetches its prompt messages through the signed-in proxy.
    if (!getAccessToken()) return 'Please sign in to use Create with AI.';
    if (!isPro && !hasByoKey && (subscription?.lifetime_ai_calls || 0) >= modelConfig.free_call_limit) {
      return 'You have no free requests remaining. Upgrade to Pro or add your own Gemini API key in Settings.';
    }
    return null;
  };

  // BYO key saved -> direct Gemini; otherwise the proxy with the tier model (same rule as the solve flow).
  const createBuilderTransport = (): BuilderTransport => {
    const models = modelConfigRef.current;
    const accessToken = getAccessToken();
    if (!models) throw new Error('Models are still loading. Please try again in a moment.');
    if (!accessToken) throw new Error('Please sign in to use Create with AI.');
    if (!isPro && aiConfig.gemini_api_key) {
      return createDirectTransport({
        accessToken,
        geminiConfig: {
          selected_model: models.byo_model.id,
          gemini_api_key: aiConfig.gemini_api_key,
          max_output_tokens: models.max_output_tokens,
        },
      });
    }
    const model = isPro ? (aiConfig.selected_model || models.default_pro_model) : models.free_model.id;
    const proxy = createProxyTransport({ model, accessToken });
    // Server-side charging: re-sync counts after every questions call settles (success or failure), proxy path only.
    return {
      ...proxy,
      questions: async goal => {
        try {
          return await proxy.questions(goal);
        } finally {
          void refreshUsageCounts();
        }
      },
    };
  };

  const refreshUsageCounts = async () => {
    const userId = authUserIdRef.current;
    if (!userId) return;
    try {
      const sub = await getUserSubscription(userId);
      if (!sub || authUserIdRef.current !== userId) return;
      setSubscription(sub);
      subscriptionRef.current = sub;
      const active = sub.subscription_status === 'active' || sub.subscription_status === 'cancelling';
      if (active) {
        const stats = await loadUsageStats(userId, sub, await ensureModelConfig());
        if (stats && authUserIdRef.current === userId) setUsageStats(stats);
      }
    } catch {
      // best effort
    }
  };

  const fetchModelConfig = async (accessToken: string): Promise<ModelConfig | null> => {
    const config = await fetchRemoteModelConfig(accessToken);
    if (!config) return null;
    setModelConfig(config);
    modelConfigRef.current = config;
    const currentModel = localStorage.getItem('ai_model');
    if (!currentModel || !config.pro_models.some(m => m.id === currentModel)) {
      setAiConfig(prev => ({ ...prev, selected_model: config.default_pro_model }));
      localStorage.setItem('ai_model', config.default_pro_model);
    }
    return config;
  };

  /** Returns the server-provided model config, fetching it if it was never loaded. */
  const ensureModelConfig = async (): Promise<ModelConfig | null> => {
    if (modelConfigRef.current) return modelConfigRef.current;
    const accessToken = getAccessToken();
    if (!accessToken) return null;
    return fetchModelConfig(accessToken);
  };

  /** Usage stats need the server-provided Pro limits; without config they stay unknown. */
  const loadUsageStats = async (
    userId: string,
    sub: UserSubscription | null,
    config: ModelConfig | null,
  ): Promise<UsageStats | null> => {
    if (!config) return null;
    return getUsageStats(userId, sub, {
      requests: config.pro_request_limit,
      audioSeconds: config.pro_audio_seconds_limit,
    });
  };

  useEffect(() => {
    if (modelConfig && authUser && !usageStats) {
      void loadUsageStats(authUser.id, subscriptionRef.current, modelConfig).then(stats => {
        if (stats) setUsageStats(prev => prev ?? stats);
      });
    }
  }, [modelConfig, authUser]);

  useEffect(() => {
    if (showSettings && authUser && !modelConfigRef.current) {
      void ensureModelConfig();
    }
  }, [showSettings, authUser]);

  const fetchDeepgramKey = async (): Promise<{ key: string; model: string; remaining_seconds: number } | null> => {
    try {
      const accessToken = getAccessToken();
      if (!accessToken) return null;
      const resp = await fetch(`${EDGE_FUNCTION_URL}/deepgram-key`, {
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          'apikey': SUPABASE_API_KEY,
        },
      });
      if (!resp.ok) {
        const err = await resp.json();
        if (resp.status === 429 && err.audio_seconds_used !== undefined) {
          setUsageStats(prev => prev ? {
            ...prev,
            audio_seconds_used: err.audio_seconds_used,
            audio_seconds_limit: err.audio_seconds_limit,
          } : prev);
        }
        setMessage(`❌ ${err.error || 'Failed to get transcription key'}`);
        return null;
      }
      const data = await resp.json();
      if (data.audio_seconds_used !== undefined) {
        setUsageStats(prev => prev ? {
          ...prev,
          audio_seconds_used: data.audio_seconds_used,
          audio_seconds_limit: data.audio_seconds_limit,
        } : prev);
      }
      if (!data.model) {
        setMessage('❌ Transcription model not provided by the server. Please try again later.');
        return null;
      }
      return { key: data.key, model: data.model, remaining_seconds: data.remaining_seconds ?? Infinity };
    } catch (e) {
      setMessage(`❌ Error fetching transcription key: ${e}`);
      return null;
    }
  };

  const startLiveTranscription = async () => {
    const isPro = subscriptionRef.current?.subscription_status === 'active' || subscriptionRef.current?.subscription_status === 'cancelling';
    if (!isPro) {
      setMessage('⚠️ Live transcription requires Pro subscription.');
      return;
    }

    setMessage('🎧 Starting to listen…');
    const models = await ensureModelConfig();
    if (!models) {
      setMessage('❌ Could not load limits from the server. Check your connection and try again.');
      return;
    }
    const dgResult = await fetchDeepgramKey();
    if (!dgResult) return;

    const effectiveMax = Math.min(models.audio_session_max_seconds, dgResult.remaining_seconds);
    if (effectiveMax <= 0) {
      setMessage('❌ Monthly audio limit reached. Check your usage in Settings.');
      return;
    }
    sessionMaxSecondsRef.current = effectiveMax;
    sessionStopTriggeredRef.current = false;

    try {
      setLiveTranscriptFinal('');
      liveTranscriptFinalRef.current = '';
      setLiveTranscriptInterim('');
      setSilenceCountdown(null);
      lastTranscriptTimeRef.current = 0;

      await invoke('start_live_transcription', {
        deepgramKey: dgResult.key,
        model: dgResult.model,
        language: interviewLanguage,
      });

      setIsLiveTranscribing(true);
      setIsRecordingAudio(true);
      setAudioSeconds(0);
      audioSecondsRef.current = 0;
      if (audioTimerRef.current) window.clearInterval(audioTimerRef.current);
      audioTimerRef.current = window.setInterval(() => {
        setAudioSeconds(s => {
          const next = s + 1;
          audioSecondsRef.current = next;
          return next;
        });
      }, 1000);
      isRecordingAudioRef.current = true;
      setMessage('');

      startSilenceDetection();
    } catch (e) {
      setMessage(`❌ Failed to start transcription: ${e}`);
      setIsLiveTranscribing(false);
    }
  };

  // Manual stop: user clicks Stop or presses hotkey — closes WebSocket
  const stopLiveTranscription = async () => {
    if (silenceTimerRef.current) {
      window.clearInterval(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    setSilenceCountdown(null);

    // Capture session duration before clearing timer
    const sessionDuration = audioSecondsRef.current;

    try {
      await invoke<string>('stop_live_transcription');
      setIsLiveTranscribing(false);
      setIsRecordingAudio(false);
      isRecordingAudioRef.current = false;
      if (audioTimerRef.current) {
        window.clearInterval(audioTimerRef.current);
        audioTimerRef.current = null;
      }

      // Log audio usage to backend
      if (sessionDuration > 0) {
        const accessToken = getAccessToken();
        if (accessToken) {
          const audioResult = await logAudioUsage(sessionDuration, accessToken);
          if (audioResult) {
            setUsageStats(prev => prev ? {
              ...prev,
              audio_seconds_used: audioResult.audio_seconds_used,
              audio_seconds_limit: audioResult.audio_seconds_limit,
            } : prev);
          }
        }
      }

      // Only send transcript that hasn't been auto-sent yet
      const unsent = liveTranscriptFinalRef.current;
      if (unsent.trim()) {
        setLiveTranscriptFinal('');
        liveTranscriptFinalRef.current = '';
        setLiveTranscriptInterim('');
        await sendTranscriptToAI(unsent);
      } else {
        setLiveTranscriptFinal('');
        liveTranscriptFinalRef.current = '';
        setLiveTranscriptInterim('');
      }
    } catch (e) {
      setIsLiveTranscribing(false);
      setIsRecordingAudio(false);
      isRecordingAudioRef.current = false;
      if (audioTimerRef.current) {
        window.clearInterval(audioTimerRef.current);
        audioTimerRef.current = null;
      }
      // Still log usage even on error
      if (sessionDuration > 0) {
        const accessToken = getAccessToken();
        if (accessToken) {
          logAudioUsage(sessionDuration, accessToken).then(audioResult => {
            if (audioResult) {
              setUsageStats(prev => prev ? {
                ...prev,
                audio_seconds_used: audioResult.audio_seconds_used,
                audio_seconds_limit: audioResult.audio_seconds_limit,
              } : prev);
            }
          });
        }
      }
      setMessage(`❌ Error stopping transcription: ${e}`);
    }
  };

  const SILENCE_THRESHOLD_MS = 3000;
  const isSendingRef = useRef(false);
  const autoSendRef = useRef<() => Promise<void>>();

  // Auto-send: silence detected — send transcript to AI but keep recording
  // Updated every render so it always has fresh closures
  autoSendRef.current = async () => {
    if (isSendingRef.current) return;
    const transcript = liveTranscriptFinalRef.current;
    if (!transcript.trim()) {
      lastTranscriptTimeRef.current = 0;
      setSilenceCountdown(null);
      return;
    }

    isSendingRef.current = true;
    setSilenceCountdown(null);

    setLiveTranscriptFinal('');
    liveTranscriptFinalRef.current = '';
    setLiveTranscriptInterim('');
    lastTranscriptTimeRef.current = 0;

    try {
      await sendTranscriptToAI(transcript);
    } finally {
      isSendingRef.current = false;
    }
  };

  const startSilenceDetection = () => {
    if (silenceTimerRef.current) window.clearInterval(silenceTimerRef.current);

    silenceTimerRef.current = window.setInterval(() => {
      if (!isLiveTranscribingRef.current) {
        if (silenceTimerRef.current) window.clearInterval(silenceTimerRef.current);
        return;
      }

      if (isSendingRef.current) return;

      const elapsed = Date.now() - lastTranscriptTimeRef.current;
      if (elapsed >= SILENCE_THRESHOLD_MS && lastTranscriptTimeRef.current > 0) {
        const remaining = Math.max(0, Math.ceil((SILENCE_THRESHOLD_MS + 2000 - elapsed) / 1000));
        if (remaining > 0) {
          setSilenceCountdown(remaining);
        } else {
          setSilenceCountdown(null);
          autoSendRef.current?.();
        }
      } else {
        setSilenceCountdown(null);
      }
    }, 500);
  };

  const estimateTokens = (text: string): number => Math.ceil(text.length / 4);

  const MAX_HISTORY_TOKENS = 100_000;
  const KEEP_RECENT_MESSAGES = 20; // last 10 Q&A pairs kept in full
  const SUMMARY_CHAR_LIMIT = 500;  // chars kept per old message in summary

  const trimConversationHistory = (history: Array<{role: string; content: string}>): Array<{role: string; content: string}> => {
    const totalTokens = history.reduce((sum, msg) => sum + estimateTokens(msg.content), 0);

    // Preserve: system prompt (index 0) + first user template message (index 1)
    const preserved: Array<{role: string; content: string}> = [];
    let trimStart = 0;
    if (history[0]?.role === 'system') {
      preserved.push(history[0]);
      trimStart = 1;
    }
    if (history[trimStart]?.role === 'user') {
      preserved.push(history[trimStart]);
      trimStart++;
    }

    const rest = history.slice(trimStart);

    if (totalTokens <= MAX_HISTORY_TOKENS && rest.length <= KEEP_RECENT_MESSAGES) return history;
    if (rest.length <= KEEP_RECENT_MESSAGES) return history;

    const oldMessages = rest.slice(0, rest.length - KEEP_RECENT_MESSAGES);
    const recentMessages = rest.slice(rest.length - KEEP_RECENT_MESSAGES);

    const summaryText = oldMessages
      .map(m => {
        const prefix = m.role === 'user' ? 'Q' : 'A';
        const truncated = m.content.length > SUMMARY_CHAR_LIMIT
          ? m.content.substring(0, SUMMARY_CHAR_LIMIT) + '…'
          : m.content;
        return `${prefix}: ${truncated}`;
      })
      .join('\n');

    const summaryMsg = {
      role: 'system' as const,
      content: `Previous conversation summary (earlier exchanges):\n${summaryText}`,
    };

    let result = [...preserved, summaryMsg, ...recentMessages];

    // Safety: if still over token limit, progressively drop oldest summaries
    let resultTokens = result.reduce((sum, msg) => sum + estimateTokens(msg.content), 0);
    while (resultTokens > MAX_HISTORY_TOKENS && result.length > KEEP_RECENT_MESSAGES + preserved.length) {
      const dropIdx = preserved.length;
      result.splice(dropIdx, 1);
      resultTokens = result.reduce((sum, msg) => sum + estimateTokens(msg.content), 0);
    }

    return result;
  };

  const sendTranscriptToAI = async (transcript: string) => {
    setIsLoading(true);
    setAiResponse('');
    setSolveFlowType('audio');
    setSolvePhase('asking');
    setMessage('🤖 Sending to AI…');

    try {
      const accessToken = getAccessToken();
      if (!accessToken) {
        setMessage('❌ Session error. Please sign in again.');
        setIsLoading(false);
        return;
      }

      // An empty/unknown model is replaced server-side by DEFAULT_PRO_MODEL.
      const model = aiConfig.selected_model || modelConfigRef.current?.default_pro_model || '';

      // Build messages array with conversation history (use ref to avoid stale closure)
      const currentHistory = conversationHistoryRef.current;
      let messages: Array<{role: string; content: string}> = [];

      if (currentHistory.length === 0) {
        // First turn — use the editable Verbal Interview system + user prompts
        const { systemPrompt, userMessage } = getConversationPrompts(
          selectedTemplate,
          interviewLanguage,
          transcript,
        );
        messages.push({ role: 'system', content: systemPrompt });
        messages.push({ role: 'user', content: userMessage });
      } else {
        // Follow-up turns — reuse history, add raw transcript
        messages = [...currentHistory];
        messages.push({ role: 'user', content: transcript });
      }

      // Trim if approaching token limit
      messages = trimConversationHistory(messages);

      const messagesJson = JSON.stringify(messages);

      const proxyResponse = await invoke<{
        response: string;
        usage?: { requests_used: number; requests_limit: number; is_paid?: boolean };
        error?: string;
      }>('query_ai_via_proxy_conversation', {
        messagesJson,
        model,
        accessToken,
      });

      if (proxyResponse.error) {
        throw new Error(proxyResponse.error);
      }

      // Update conversation history + display transcripts
      const newHistory = [...messages, { role: 'assistant', content: proxyResponse.response }];
      setConversationHistory(newHistory);
      conversationHistoryRef.current = newHistory;
      setDisplayTranscripts(prev => [...prev, transcript]);

      setAiResponse(proxyResponse.response);
      setSolvePhase('idle');
      setMessage('');

      if (proxyResponse.usage) {
        setUsageStats(prev => prev ? {
          ...prev,
          requests_used: proxyResponse.usage!.requests_used,
        } : prev);
        if (!proxyResponse.usage.is_paid && authUser?.id) {
          const updatedSub = await getUserSubscription(authUser.id);
          if (updatedSub) setSubscription(updatedSub);
        }
      }
    } catch (e) {
      setSolvePhase('error');
      setMessage(`❌ Error: ${String(e)}`);
    } finally {
      setIsLoading(false);
    }
  };

  const clearConversationHistory = () => {
    setConversationHistory([]);
    conversationHistoryRef.current = [];
    setDisplayTranscripts([]);
    setLiveTranscriptFinal('');
    liveTranscriptFinalRef.current = '';
    setLiveTranscriptInterim('');
    setAiResponse('');
    setMessage('Conversation cleared — starting fresh.');
  };

  useEffect(() => {
    // Determine OS so Settings can show platform-specific hotkeys.
    (async () => {
      try {
        const os = await invoke<string>('get_os');
        const normalized = os.toLowerCase();
        if (normalized === 'macos') setRuntimePlatform('macos');
        else if (normalized === 'windows') setRuntimePlatform('windows');
        else if (normalized === 'linux') setRuntimePlatform('linux');
        else setRuntimePlatform('unknown');
      } catch {
        // Fallback for browser-only testing (http://127.0.0.1:1420/)
        const ua = (typeof navigator !== 'undefined' ? navigator.userAgent : '').toLowerCase();
        if (ua.includes('mac os') || ua.includes('macintosh')) setRuntimePlatform('macos');
        else if (ua.includes('windows')) setRuntimePlatform('windows');
        else if (ua.includes('linux')) setRuntimePlatform('linux');
        else setRuntimePlatform('unknown');
      }
    })();
  }, []);

  // Load document placeholders from disk and cache them in localStorage for sync access in buildPrompt.
  // Called on startup and again whenever the Upload Docs or Variables screen opens, so name-conflict checks
  // see documents another window (e.g. the desktop worker) added since this one started.
  const refreshDocumentPlaceholders = async () => {
    try {
      const placeholders = await invoke<DocumentPlaceholder[]>('get_document_placeholders');
      setDocumentPlaceholders(placeholders);
      const forPrompts: StoredDocPlaceholder[] = placeholders.map(p => ({
        name: p.name,
        extractedText: p.extracted_text,
      }));
      localStorage.setItem('document_placeholders', JSON.stringify(forPrompts));
    } catch {
      // Non-critical — placeholders just won't be available
    }
  };
  useEffect(() => {
    void refreshDocumentPlaceholders();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Global hotkey support (registered on Rust side). This lets user stay in Chrome and trigger Solve.
  useEffect(() => {
    // React StrictMode (dev) mounts/unmounts components to detect side effects.
    // `listen()` is async; if we unmount before it resolves, we may leak a listener.
    // Use a cancellation-safe pattern: store unsubs and if cancelled, immediately unlisten.
    let cancelled = false;
    const unsubs: Array<() => void> = [];

    (async () => {
      try {
        const uText = await listen('hotkey-solve-text', async () => {
          if (solveWithAIRef.current) await solveWithAIRef.current('text');
        });
        if (cancelled) { uText(); return; }
        unsubs.push(uText);

        const uShot = await listen('hotkey-solve-screenshot', async () => {
          if (solveWithAIRef.current) await solveWithAIRef.current('screenshot');
        });
        if (cancelled) { uShot(); return; }
        unsubs.push(uShot);

        const uAudio = await listen('hotkey-audio-toggle', async () => {
          announcementDismissedRef.current = true;
          setShowAnnouncement(false);
          const audio = (allSourcesRef.current || []).find((s) => isAudio(s) && s.id === 'audio') as any;
          setSelectedTab(audio || ({ id: 'audio', name: 'Audio (System)', source_type: 'audio' } as any));
          // toggleAudioRecording switches to the Audio prompt, for Pro users only
          await toggleAudioRecording();
        });
        if (cancelled) { uAudio(); return; }
        unsubs.push(uAudio);

        const uScrollUp = await listen('hotkey-scroll-up', async () => {
          const el = contentScrollRef.current;
          if (el) el.scrollBy({ top: -260, behavior: 'smooth' });
        });
        if (cancelled) { uScrollUp(); return; }
        unsubs.push(uScrollUp);

        const uScrollDown = await listen('hotkey-scroll-down', async () => {
          const el = contentScrollRef.current;
          if (el) el.scrollBy({ top: 260, behavior: 'smooth' });
        });
        if (cancelled) { uScrollDown(); return; }
        unsubs.push(uScrollDown);

        const uMoveUp = await listen('hotkey-move-up', async () => {
          await invoke('move_window_by', { dx: 0, dy: -80 });
        });
        if (cancelled) { uMoveUp(); return; }
        unsubs.push(uMoveUp);

        const uMoveDown = await listen('hotkey-move-down', async () => {
          await invoke('move_window_by', { dx: 0, dy: 80 });
        });
        if (cancelled) { uMoveDown(); return; }
        unsubs.push(uMoveDown);

        const uMoveLeft = await listen('hotkey-move-left', async () => {
          await invoke('move_window_by', { dx: -80, dy: 0 });
        });
        if (cancelled) { uMoveLeft(); return; }
        unsubs.push(uMoveLeft);

        const uMoveRight = await listen('hotkey-move-right', async () => {
          await invoke('move_window_by', { dx: 80, dy: 0 });
        });
        if (cancelled) { uMoveRight(); return; }
        unsubs.push(uMoveRight);

        const uSolveSelection = await listen<{ text: string; reason: string | null }>('hotkey-solve-selection', async (event) => {
          if (solveSelectionWithAIRef.current) {
            await solveSelectionWithAIRef.current(event.payload?.text ?? '', event.payload?.reason);
          }
        });
        if (cancelled) { uSolveSelection(); return; }
        unsubs.push(uSolveSelection);
      } catch (e) {
        // Silent fail - hotkey registration error
      }
    })();

    return () => {
      cancelled = true;
      for (const u of unsubs) {
        try { u(); } catch {}
      }
    };
  }, []);
  
  // Keep templates registry initialized once (used by PromptEditor / PromptListView).
  // PromptListView reads templates internally on mount; no extra state needed here.
  useEffect(() => {
    getAllTemplates();
  }, []);

  useEffect(() => {
    if (showSettings) {
      if (settingsTab === 'hotkeys') {
        loadHotkeys();
      }
      if (settingsTab === 'hotkeys' || settingsTab === 'app') {
        invoke<{ swallowing_active: boolean; blur_prevention_active: boolean; macos_accessibility_granted: boolean }>('get_stealth_status')
          .then(setStealthStatus)
          .catch(() => {});
      }
      if (settingsTab === 'app') {
        setAdminRestartStatus('');
        invoke<{ run_as_admin: boolean; is_elevated: boolean }>('get_admin_status')
          .then(setAdminStatus)
          .catch(() => {});
      }
    }
  }, [showSettings, settingsTab]);


  const loadHotkeys = async () => {
    try {
      const cfg = await invoke<HotkeysConfig>('get_hotkeys');
      setHotkeysDraft(cfg);
      setActiveHotkeys(cfg);
      setHotkeysStatus('');
      try {
        const status = await invoke<{ swallowing_active: boolean; blur_prevention_active: boolean; macos_accessibility_granted: boolean }>('get_stealth_status');
        setStealthStatus(status);
      } catch {
        // ignore
      }
    } catch (e) {
      setHotkeysStatus(`Failed to load hotkeys: ${String(e)}`);
    }
  };

  useEffect(() => {
    invoke<HotkeysConfig>('get_hotkeys').then(setActiveHotkeys).catch(() => {});
    invoke<HotkeysConfig>('get_default_hotkeys').then(setDefaultHotkeys).catch(() => {});
    invoke<{ run_as_admin: boolean; is_elevated: boolean }>('get_admin_status')
      .then(setAdminStatus)
      .catch(() => {});
  }, []);

  const saveHotkeys = async () => {
    try {
      setHotkeysStatus('Saving...');
      const updated = await invoke<HotkeysConfig>('set_hotkeys', {
        textHotkey: hotkeysDraft.text,
        screenshotHotkey: hotkeysDraft.screenshot,
        audioToggleHotkey: hotkeysDraft.audio_toggle,
        scrollUpHotkey: hotkeysDraft.scroll_up,
        scrollDownHotkey: hotkeysDraft.scroll_down,
        moveUpHotkey: hotkeysDraft.move_up,
        moveDownHotkey: hotkeysDraft.move_down,
        moveLeftHotkey: hotkeysDraft.move_left,
        moveRightHotkey: hotkeysDraft.move_right,
        toggleVisibilityHotkey: hotkeysDraft.toggle_visibility,
        quitAppHotkey: hotkeysDraft.quit_app,
        captureSelectionHotkey: hotkeysDraft.capture_selection,
      });
      setHotkeysDraft(updated);
      setActiveHotkeys(updated);
      setHotkeysStatus('Saved.');
      try {
        const status = await invoke<{ swallowing_active: boolean; blur_prevention_active: boolean; macos_accessibility_granted: boolean }>('get_stealth_status');
        setStealthStatus(status);
      } catch {
        // ignore
      }
    } catch (e) {
      setHotkeysStatus(`❌ ${String(e)}`);
    }
  };

  const resetHotkeys = async () => {
    try {
      setHotkeysStatus('Resetting...');
      const updated = await invoke<HotkeysConfig>('reset_hotkeys_to_default');
      setHotkeysDraft(updated);
      setActiveHotkeys(updated);
      setHotkeysStatus('Reset to defaults.');
      try {
        const status = await invoke<{ swallowing_active: boolean; blur_prevention_active: boolean; macos_accessibility_granted: boolean }>('get_stealth_status');
        setStealthStatus(status);
      } catch {
        // ignore
      }
    } catch (e) {
      setHotkeysStatus(`❌ ${String(e)}`);
    }
  };

  const handleRequestAccessibility = async () => {
    try {
      await invoke('request_accessibility');
      // Wait a moment for System Settings or user toggle, then refresh status
      setTimeout(async () => {
        try {
          const status = await invoke<{ swallowing_active: boolean; blur_prevention_active: boolean; macos_accessibility_granted: boolean }>('refresh_stealth_status');
          setStealthStatus(status);
        } catch {
          // ignore
        }
      }, 1000);
    } catch (e) {
      console.error('Failed to request accessibility:', e);
    }
  };

  const setup = useSetupStatus(cdpReady, isPro, () => { handleRefreshStealthStatus(); });

  const handleOpacityChange = (opacity: number) => {
    setWindowOpacity(opacity);
    localStorage.setItem('window_opacity', opacity.toString());
    invoke('set_window_opacity', { opacity }).catch(console.error);
  };

  const handleThemeChange = (next: 'light' | 'dark') => {
    setTheme(next);
    localStorage.setItem('app_theme', next);
    document.documentElement.setAttribute('data-theme', next);
  };

  const handleStealthModeChange = (enabled: boolean) => {
    setStealthMode(enabled);
    localStorage.setItem('stealth_mode', enabled.toString());
    invoke('set_stealth_mode', { enabled })
      .then(() => invoke<typeof stealthStatus>('get_stealth_status'))
      .then(status => setStealthStatus(status))
      .catch(console.error);
  };

  const handleRunAsAdminChange = async (enabled: boolean) => {
    setAdminRestartStatus('');
    try {
      await invoke('set_run_as_admin', { enabled });
      const status = await invoke<{ run_as_admin: boolean; is_elevated: boolean }>('get_admin_status');
      setAdminStatus(status);
    } catch (e) {
      setAdminRestartStatus(`Failed to save setting: ${String(e)}`);
    }
  };

  const handleRestartNow = async () => {
    setAdminRestartStatus('Restarting...');
    try {
      await invoke('restart_app');
    } catch (e) {
      setAdminRestartStatus(`❌ ${String(e)}`);
    }
  };

  const handleShowSetup = () => {
    setup.show();
    if (showSettings) handleCloseSettings();
  };

  const setupChecklistProps = {
    steps: setup.steps,
    requested: setup.requested,
    isOpeningChrome,
    onOpenChrome: () => { openChromeCdp(); },
    onDownloadChrome: () => { invoke('open_url', { url: 'https://www.google.com/chrome/' }); },
    onGrant: setup.grant,
    onRestart: () => { invoke('restart_app'); },
    onRecheck: setup.recheck,
  };

  const handleRefreshStealthStatus = async () => {
    try {
      const status = await invoke<{ swallowing_active: boolean; blur_prevention_active: boolean; macos_accessibility_granted: boolean }>('refresh_stealth_status');
      setStealthStatus(status);
    } catch (e) {
      console.error('Failed to refresh stealth status:', e);
    }
  };

  const handleOpenSettings = () => openSettingsAt('models');

  const openSettingsAt = async (tab: typeof settingsTab) => {
    
    try {
      const currentSize = await invoke<{ width: number; height: number }>('get_window_inner_size');
      
      // Match the app's default window size from `src-tauri/tauri.conf.json`
      // so Settings content is always fully visible after a user resizes.
      const DEFAULT_WIDTH = 550;
      const DEFAULT_HEIGHT = 900;

      // Always save the user's current size on Settings open so we can restore it on close.
      setPreviousWindowSize({ width: currentSize.width, height: currentSize.height });

      // Force resize BEFORE opening the modal (more reliable).
      // Prefer backend resize (native context), fall back to JS API.
      try {
        await invoke('resize_window', { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT });
      } catch (e) {
        // Silent fail - resize error
      }

      // Give the OS a moment to apply resize before showing modal.
      await new Promise((r) => setTimeout(r, 150));
    } catch (error) {
      console.error('❌ Window resize error:', error);
    }

    // Open modal AFTER resize attempt.
    setSettingsTab(tab);
    setShowSettings(true);
  };

  const handleCloseSettings = async () => {
    setShowSettings(false);
    
    setTimeout(async () => {
      if (previousWindowSize) {
        try {
          
          await invoke('resize_window', { width: previousWindowSize.width, height: previousWindowSize.height });
          setPreviousWindowSize(null);
        } catch (error) {
          console.error('❌ Restore error:', error);
          setPreviousWindowSize(null);
        }
      } else {
      }
    }, 100);
  };


  // ========== SUPABASE AUTH HANDLERS ==========
  const fetchAnnouncement = async (email: string | undefined, sub: UserSubscription | null) => {
    if (!email) return;
    
    try {
      const userType = (sub?.subscription_status === 'active' || sub?.subscription_status === 'cancelling') ? 'pro' : 'free';
      const appVersion = packageJson.version;
      
      
      // Get access token from localStorage
      const SUPABASE_URL = 'https://uudwpcjxbwtszhhcgybj.supabase.co';
      const storageKey = `sb-${SUPABASE_URL.split('//')[1].split('.')[0]}-auth-token`;
      const storedSession = localStorage.getItem(storageKey);
      
      let accessToken = '';
      if (storedSession) {
        try {
          const session = JSON.parse(storedSession);
          accessToken = session.access_token || '';
        } catch (e) {
          console.error('[Announcement] Failed to parse session:', e);
        }
      }
      
      const response = await fetch(`${EDGE_FUNCTION_URL}/notification`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${accessToken}`,
          'apikey': SUPABASE_API_KEY,
        },
        body: JSON.stringify({
          email,
          user_type: userType,
          app_version: appVersion,
        }),
      });
      
      if (!response.ok) {
        console.error('[Announcement] Fetch failed:', response.status);
        return;
      }
      
      const data = await response.json();
      
      if (data.announcement) {
        setAnnouncement(data.announcement);
        if (!announcementDismissedRef.current) {
          setShowAnnouncement(true);
        }
      } else {
        setAnnouncement(null);
        setShowAnnouncement(false);
      }
    } catch (error) {
      console.error('[Announcement] Error fetching:', error);
    }
  };

  const handleAuthSuccess = async () => {
    
    // Close settings modal if open (e.g., user signed out from Account tab)
    setShowSettings(false);
    
    // Clear any previous status messages and AI response from previous session
    setMessage('');
    setAiResponse('');
    
    // Since we bypass Supabase JS client, onAuthStateChange doesn't fire
    // We need to manually get the session from localStorage and update state
    const SUPABASE_URL = 'https://uudwpcjxbwtszhhcgybj.supabase.co';
    const storageKey = `sb-${SUPABASE_URL.split('//')[1].split('.')[0]}-auth-token`;
    const storedSession = localStorage.getItem(storageKey);
    
    if (storedSession) {
      try {
        const session = JSON.parse(storedSession);
        
        setAuthSession(session);
        setAuthUser(session.user);
        
        // Fetch subscription and usage data
        if (session.user?.id) {
          const configPromise = fetchModelConfig(session.access_token);
          const sub = await getUserSubscription(session.user.id);
          setSubscription(sub);
          setUsageStats(await loadUsageStats(session.user.id, sub, await configPromise));

          // Fetch announcement
          await fetchAnnouncement(session.user.email, sub);
        }
      } catch (e) {
        console.error('[App] Failed to parse stored session:', e);
      }
    } else {
    }
  };

  const handleSignOut = async () => {
    try {
      await supabaseSignOut();
      // Note: Don't clear cracking_interview_remember_me or saved credentials here.
      // "Remember me" means credentials persist across sign-out/sign-in cycles.
      setAuthUser(null);
      authUserIdRef.current = null;
      setBuilderPromptName(null);
      setAuthSession(null);
      setSubscription(null);
      setUsageStats(null);
      setAnnouncement(null);
      setShowAnnouncement(false);
      announcementDismissedRef.current = false;
      setMessage('✅ Signed out successfully');
    } catch (error) {
      setMessage(`❌ Sign out failed: ${error}`);
    }
  };

  const handleSubscribe = async () => {
    if (!authUser || !authUser.email) {
      setMessage('❌ Please sign in first');
      return;
    }

    setIsSubscribing(true);
    setMessage('🔄 Opening Stripe checkout...');

    try {
      const checkoutUrl = await createCheckoutSession(authUser.id, authUser.email);
      
      if (checkoutUrl) {
        // Open Stripe checkout in system browser using Tauri command
        try {
          await invoke('open_external_url', { url: checkoutUrl });
          setMessage('✅ Checkout opened in browser. Complete payment there.');
        } catch (e) {
          // Fallback to window.open
          window.open(checkoutUrl, '_blank');
          setMessage('✅ Checkout opened. Complete payment to activate subscription.');
        }
      } else {
        setMessage('❌ Failed to create checkout session');
      }
    } catch (error) {
      setMessage(`❌ Subscription error: ${error}`);
    } finally {
      setIsSubscribing(false);
    }
  };

  // Helper to check if user can use AI proxy (has quota remaining)
  // Returns { allowed, reason, useBYOKey } - useBYOKey indicates free user should use their own Gemini key
  const canUseAIProxy = (freeCallLimit: number): { allowed: boolean; reason?: string; useBYOKey?: boolean } => {
    if (!subscription) {
      return { allowed: false, reason: 'Not signed in' };
    }

    const isPaid = subscription.subscription_status === 'active' || subscription.subscription_status === 'cancelling';

    if (isPaid) {
      // Paid user - check monthly quota
      if (usageStats && usageStats.requests_used >= usageStats.requests_limit) {
        return { 
          allowed: false, 
          reason: `Monthly quota exceeded (${usageStats.requests_limit} requests). Resets on ${usageStats.period_end.toLocaleDateString()}`
        };
      }
      return { allowed: true };
    } else {
      const lifetimeUsed = subscription.lifetime_ai_calls || 0;
      // A saved Gemini key is always used by non-Pro users (free tries are not spent while it is saved).
      if (aiConfig.gemini_api_key) {
        return { allowed: true, useBYOKey: true };
      }
      if (lifetimeUsed >= freeCallLimit) {
        return { 
          allowed: false, 
          reason: `Free trial expired (${freeCallLimit} lifetime calls used). Add your own Gemini API key or subscribe to continue.`
        };
      }
      return { allowed: true };
    }
  };

  useEffect(() => {
    // Fetch tabs when CDP becomes ready
    if (cdpReady) {
      fetchTabs();
    } else {
      // CDP closed - remove Chrome tabs from sources and reselect if needed
      // Displays and Audio don't depend on Chrome, so keep them.
      setAllSources(prev => {
        const nonChrome = prev.filter(s => !isChromeTab(s));

        // If current selection was a Chrome tab, switch to first display (or Audio)
        if (selectedTab && isChromeTab(selectedTab)) {
          setSelectedTab(pickDefaultSource(nonChrome));
        }

        return nonChrome;
      });
      
      // Clear any "CDP opened" message when CDP closes
      setMessage(prev => prev.includes('Chrome CDP opened') ? '' : prev);
    }
  }, [cdpReady]);

  const checkCdpStatus = async () => {
    try {
      const [status, mode] = await Promise.all([
        invoke<string>('get_cdp_status'),
        invoke<string>('get_chrome_connection_mode'),
      ]);
      setCdpStatus(status);
      setCdpReady(status.includes('🟢'));
      setChromeConnectionMode(mode as 'user' | 'app' | 'none');
    } catch (error) {
      setCdpStatus('🔴 Error');
      setCdpReady(false);
      setChromeConnectionMode('none');
    }
  };

  const openChromeCdp = async () => {
    if (isOpeningChrome || isLoading) return;

    setIsOpeningChrome(true);
    setIsLoading(true);
    setMessage('🔍 Detecting Chrome… (if Chrome asks for permission, click Allow)');

    try {
      const result = await invoke<string>('open_chrome_cdp');
      setMessage(`✅ ${result}`);
      setTimeout(() => checkCdpStatus(), 1000);
    } catch (error: any) {
      const msg = String(error);
      // Surface the "check for permission dialog" error with extra visibility
      if (msg.includes('permission dialog') || msg.includes('Allow')) {
        setMessage(`⚠️ ${msg}`);
      } else {
        setMessage(`❌ ${msg}`);
      }
    } finally {
      setIsLoading(false);
      setTimeout(() => setIsOpeningChrome(false), 2000);
    }
  };

  const fetchTabs = async () => {
    setIsRefreshing(true);
    try {
      // Fetch displays (always available)
      const displaysData = await invoke<DisplayInfo[]>('get_displays');
      
      // Fetch thumbnails for displays (5s timeout each)
      const displaysWithThumbnails = await Promise.all(
        displaysData.map(async (display) => {
          try {
            const thumbnail = await Promise.race([
              invoke<string>('get_display_thumbnail', { displayId: display.id }),
              new Promise<string>((_, reject) => setTimeout(() => reject('timeout'), 5000)),
            ]);
            return { ...display, thumbnail };
          } catch {
            return display;
          }
        })
      );
      
      // Fetch Chrome tabs if CDP ready (8s timeout for tab list)
      let chromeTabs: ChromeTab[] = [];
      if (cdpReady) {
        try {
          chromeTabs = await Promise.race([
            invoke<ChromeTab[]>('get_active_chrome_tabs', { windowId: null }),
            new Promise<ChromeTab[]>((_, reject) => setTimeout(() => reject('timeout'), 8000)),
          ]);
        } catch {
          chromeTabs = [];
        }
        
        // Fetch thumbnails for Chrome tabs (6s timeout each)
        chromeTabs = await Promise.all(
          chromeTabs.map(async (tab) => {
            try {
              const thumbnail = await Promise.race([
                invoke<string>('get_tab_thumbnail', { tabId: tab.id }),
                new Promise<string>((_, reject) => setTimeout(() => reject('timeout'), 6000)),
              ]);
              return { ...tab, thumbnail };
            } catch {
              return tab;
            }
          })
        );
      }
      
      // Add Audio source (always available) + combine all sources (Chrome tabs, displays, then Audio)
      // Audio records BOTH system audio (Zoom/Teams) AND microphone for interview capture
      const audioSource: AudioSource = {
        id: 'audio',
        name: 'Audio (System)',
        source_type: 'audio',
      };
      const combined: InputSource[] = [...chromeTabs, ...displaysWithThumbnails, audioSource];
      setAllSources(combined);
      
      // Read the selection now, not when this (slow) refresh started: a Solve may have switched it.
      const selectedTab = selectedTabRef.current;
      const currentSelection = !selectedTab ? undefined
        : isChromeTab(selectedTab) ? activeTabForSelection(selectedTab, chromeTabs)
        : combined.find(s => s.id === selectedTab.id);
      if (currentSelection) {
        setSelectedTab(currentSelection);
        if (currentSelection.id !== selectedTab!.id && isChromeTab(currentSelection)) {
          setMessage(`Selected: ${decodeHtmlEntities(currentSelection.title?.trim() || currentSelection.url)}`);
        }
      }
      // If selected tab is no longer in the list, select first available source
      else if (selectedTab) {
        if (combined.length > 0) {
          setSelectedTab(pickDefaultSource(combined));
          setMessage('Previous selection unavailable, switched to the default source');
        } else {
          setSelectedTab(null);
          setMessage('No sources available');
        }
      }
      
      // Auto-select first source if none selected
      else if (combined.length > 0 && !selectedTab) {
        setSelectedTab(pickDefaultSource(combined));
      }
    } catch (error) {
      console.error('Failed to fetch sources:', error);
    } finally {
      setIsRefreshing(false);
    }
  };

  const solveWithAI = async (mode: 'auto' | 'text' | 'screenshot' = 'auto') => {
    // Hide announcement on any AI query (unconditional to avoid stale closure issues with hotkeys)
    announcementDismissedRef.current = true;
    setShowAnnouncement(false);
    
    let sourceToUse = selectedTab ?? pickDefaultSource(allSources);

    // The user may have switched tabs (or the tab navigated) since the list was refreshed:
    // re-resolve the active tab of the selected tab's window right before sending anything.
    if (sourceToUse && isChromeTab(sourceToUse) && cdpReady) {
      const selected: ChromeTab = sourceToUse;
      try {
        const tabs = await Promise.race([
          invoke<ChromeTab[]>('get_active_chrome_tabs', { windowId: selected.window_id ?? null }),
          new Promise<ChromeTab[]>((_, reject) => setTimeout(() => reject('timeout'), 2000)),
        ]);
        const current = activeTabForSelection(selected, tabs);
        if (current) {
          sourceToUse = { ...current, thumbnail: current.id === selected.id ? selected.thumbnail : undefined };
          setSelectedTab(sourceToUse);
          if (current.id !== selected.id) {
            setMessage(`Selected: ${decodeHtmlEntities(current.title?.trim() || current.url)}`);
          }
        }
      } catch {
        // Fall back to the cached tab info.
      }
    }

    if (!selectedTab && sourceToUse) {
      // Keep UI selection in sync so the user can see what was used.
      setSelectedTab(sourceToUse);
    }

    if (!sourceToUse) {
      setMessage('❌ No input source available');
      return;
    }

    // WARNING: If audio prompt is selected but source is not audio, show warning
    if (selectedTemplate === PromptTemplate.VerbalInterviewAudio && !isAudio(sourceToUse)) {
      setShowAudioPromptWarning(true);
      return;
    }

    // Check if user is authenticated
    if (!authUser) {
      setMessage('❌ Please sign in first');
      return;
    }

    // Determine user tier
    const isPro = subscription?.subscription_status === 'active' || subscription?.subscription_status === 'cancelling';

    const models = await ensureModelConfig();
    if (!models) {
      setMessage('❌ Could not load AI models from the server. Check your connection and try again.');
      return;
    }

    // Free user restrictions
    if (!isPro) {
      // Free users can only use allowed domains (displays have no URL, so they're allowed)
      if (!isAudio(sourceToUse) && !isDisplay(sourceToUse)) {
        const tab = sourceToUse as ChromeTab;
        const url = tab.url || '';
        if (!isFreeTierUrlAllowed(models, url)) {
          setMessage(`⚠️ Free tier only works on: ${models.free_allowed_domains.join(', ')}. Upgrade to Pro for unlimited access.`);
          return;
        }
      }
    }

    // Audio source: toggle recording or stop+solve
    if (isAudio(sourceToUse)) {
      await toggleAudioRecording();
      return;
    }

    // Check quota before making request
    const quotaCheck = canUseAIProxy(models.free_call_limit);
    if (!quotaCheck.allowed) {
      setMessage(`⚠️ ${quotaCheck.reason}`);
      return;
    }

    // Check if using BYO Gemini API key (free user with exhausted quota but has own key)
    const useBYOKey = quotaCheck.useBYOKey && aiConfig.gemini_api_key;

    // Get access token for proxy calls (not needed for BYO key)
    let accessToken = '';
    if (!useBYOKey) {
      const SUPABASE_URL = 'https://uudwpcjxbwtszhhcgybj.supabase.co';
      const storageKey = `sb-${SUPABASE_URL.split('//')[1].split('.')[0]}-auth-token`;
      const storedSession = localStorage.getItem(storageKey);
      
      if (storedSession) {
        try {
          const session = JSON.parse(storedSession);
          accessToken = session.access_token || '';
        } catch {
          setMessage('❌ Session error. Please sign in again.');
          return;
        }
      }
      
      if (!accessToken) {
        setMessage('❌ Please sign in to use AI features.');
        return;
      }
    }

    const modelToUse = useBYOKey
      ? models.byo_model.id
      : (isPro ? (aiConfig.selected_model || models.default_pro_model) : models.free_model.id);

    setIsLoading(true);
    setAiResponse('');
    setSolvePhase('idle');
    setSolveFlowType(null);
    
    try {
      let responseText: string;
      
      if (isDisplay(sourceToUse)) {
        // Display/Screen capture - always uses screenshot
        setSolveFlowType('screenshot');
        setSolvePhase('capture');
        setMessage('📸 Capturing display...');
        const screenshotPath = await invoke<string>('capture_display_screenshot', {
          displayId: sourceToUse.id
        });

        setSolvePhase('asking');
        setMessage('🤖 Analyzing screenshot with AI...');
        const prompt = buildPrompt(selectedTemplate);

        if (useBYOKey) {
          responseText = await invoke<string>('query_ai_with_image', {
            prompt,
            imagePaths: [screenshotPath],
            config: {
              selected_model: modelToUse,
              gemini_api_key: aiConfig.gemini_api_key || '',
              max_output_tokens: models.max_output_tokens,
            },
          });
        } else {
          const proxyResponse = await invoke<{ response: string; usage?: { requests_used: number; requests_limit: number; is_paid?: boolean }; error?: string }>('query_ai_via_proxy_with_image', {
            prompt,
            imagePaths: [screenshotPath],
            model: modelToUse,
            accessToken,
          });

          if (proxyResponse.error) {
            throw new Error(proxyResponse.error);
          }
          responseText = proxyResponse.response;

          // Update usage stats if returned
          if (proxyResponse.usage) {
            setUsageStats(prev => prev ? {
              ...prev,
              requests_used: proxyResponse.usage!.requests_used,
            } : prev);
            // Refresh subscription for free users (lifetime_ai_calls updated)
            if (!proxyResponse.usage.is_paid && authUser?.id) {
              const updatedSub = await getUserSubscription(authUser.id);
              if (updatedSub) setSubscription(updatedSub);
            }
          }
        }
      } else if (mode === 'screenshot' || (mode === 'auto' && useScreenshot)) {
        // Chrome tab - screenshot mode
        setSolveFlowType('screenshot');
        setSolvePhase('screenshot');
        if ((sourceToUse as ChromeTab).visible === false) {
          setSolvePhase('error');
          setMessage(CHROME_HIDDEN_MESSAGE);
          return;
        }
        setMessage('📸 Taking screenshot...');

        const screenshotPath = await invoke<string>('capture_tab_screenshot', { 
          tabId: sourceToUse.id 
        });
        
        setSolvePhase('asking');
        setMessage('🤖 Analyzing screenshot with AI...');
        const prompt = buildPrompt(selectedTemplate);
        
        if (useBYOKey) {
          // Use direct Gemini API with user's own key
          // Pass source_url for domain validation in Rust
          const tabUrl = !isDisplay(sourceToUse) && !isAudio(sourceToUse) ? (sourceToUse as ChromeTab).url : undefined;
          responseText = await invoke<string>('query_ai_with_image', {
            prompt,
            imagePaths: [screenshotPath],
            config: {
              selected_model: modelToUse, 
              gemini_api_key: aiConfig.gemini_api_key || '', 
              max_output_tokens: models.max_output_tokens,
            },
            sourceUrl: tabUrl,
          });
        } else {
          // Pass source_url for server-side domain validation
          const tabUrl = !isDisplay(sourceToUse) && !isAudio(sourceToUse) ? (sourceToUse as ChromeTab).url : undefined;
          const proxyResponse = await invoke<{ response: string; usage?: { requests_used: number; requests_limit: number; is_paid?: boolean }; error?: string }>('query_ai_via_proxy_with_image', {
            prompt,
            imagePaths: [screenshotPath],
            model: modelToUse,
            accessToken,
            sourceUrl: tabUrl,
          });
          
          if (proxyResponse.error) {
            throw new Error(proxyResponse.error);
          }
          responseText = proxyResponse.response;
          
          if (proxyResponse.usage) {
            setUsageStats(prev => prev ? {
              ...prev,
              requests_used: proxyResponse.usage!.requests_used,
            } : prev);
            // Refresh subscription for free users (lifetime_ai_calls updated)
            if (!proxyResponse.usage.is_paid && authUser?.id) {
              const updatedSub = await getUserSubscription(authUser.id);
              if (updatedSub) setSubscription(updatedSub);
            }
          }
        }
      } else {
        // Chrome tab - text mode
        // Hidden window: the tab is only the last one seen there (or a guess), so don't send it.
        if ((sourceToUse as ChromeTab).visible === false) {
          setSolvePhase('error');
          setMessage(CHROME_HIDDEN_MESSAGE);
          return;
        }
        setSolvePhase('extract');
        setMessage('📝 Extracting text...');

        // The extraction script itself waits (max 300ms) for the page to settle.
        const tabId = sourceToUse.id;
        const tabUrl = (sourceToUse as ChromeTab).url;
        const extraction = await invoke<TabExtraction>('extract_tab_text', { tabId });
        const text = extraction.text;

        // Pictures go along with the text: original image files from Chrome's own copy, and a
        // tab screenshot for drawn content (charts, whiteboards) or near-empty pages.
        const imagePaths: string[] = [];
        let wantScreenshot = needsTabScreenshot(extraction);
        if (extraction.images.length > 0) {
          setMessage('🖼️ Collecting question images...');
          const pageImages = await invoke<(string | null)[]>('get_tab_images', {
            tabId,
            urls: extraction.images.map(img => img.src),
          });
          for (const path of pageImages) if (path) imagePaths.push(path);
          if (pageImages.some(path => !path)) wantScreenshot = true;
        }
        if (wantScreenshot && imagePaths.length < MAX_QUESTION_IMAGES) {
          setMessage(isWhiteboard(extraction) ? '🖼️ Whiteboard detected — capturing the visible area...' : '📸 Capturing the page...');
          if (extraction.drawn.length > 0) {
            const scrolled = await invoke<string>('scroll_drawing_into_view', { tabId, rect: extraction.drawn[0] });
            if (scrolled === 'scrolled') await new Promise(resolve => setTimeout(resolve, 150));
          }
          imagePaths.push(await invoke<string>('capture_tab_screenshot', { tabId }));
        }

        setSolvePhase('asking');
        setMessage('🤖 Asking AI...');
        const prompt = buildPrompt(selectedTemplate, text);

        if (useBYOKey) {
          // Use direct Gemini API with user's own key
          // Pass source_url for domain validation in Rust
          const config = {
            selected_model: modelToUse,
            gemini_api_key: aiConfig.gemini_api_key || '',
            max_output_tokens: models.max_output_tokens,
          };
          responseText = imagePaths.length > 0
            ? await invoke<string>('query_ai_with_image', { prompt, imagePaths, config, sourceUrl: tabUrl })
            : await invoke<string>('query_ai', { prompt, config, sourceUrl: tabUrl });
        } else {
          // Pass source_url for server-side domain validation
          type ProxyResponse = { response: string; usage?: { requests_used: number; requests_limit: number; is_paid?: boolean }; error?: string };
          const proxyResponse = imagePaths.length > 0
            ? await invoke<ProxyResponse>('query_ai_via_proxy_with_image', { prompt, imagePaths, model: modelToUse, accessToken, sourceUrl: tabUrl })
            : await invoke<ProxyResponse>('query_ai_via_proxy', { prompt, model: modelToUse, accessToken, sourceUrl: tabUrl });
          
          if (proxyResponse.error) {
            throw new Error(proxyResponse.error);
          }
          responseText = proxyResponse.response;
          
          if (proxyResponse.usage) {
            setUsageStats(prev => prev ? {
              ...prev,
              requests_used: proxyResponse.usage!.requests_used,
            } : prev);
            // Refresh subscription for free users (lifetime_ai_calls updated)
            if (!proxyResponse.usage.is_paid && authUser?.id) {
              const updatedSub = await getUserSubscription(authUser.id);
              if (updatedSub) setSubscription(updatedSub);
            }
          }
        }
      }
      
      setAiResponse(responseText);
      setSolvePhase('idle');
      setMessage('');
    } catch (error) {
      setSolvePhase('error');
      setMessage(`❌ Error: ${error}`);
    } finally {
      setIsLoading(false);
    }
  };

  const solveSelectionWithAI = async (capturedText: string, reason?: string | null) => {
    announcementDismissedRef.current = true;
    setShowAnnouncement(false);

    if (!authUser) {
      setSolvePhase('idle');
      setMessage('❌ Please sign in first');
      return;
    }

    const isPro = subscription?.subscription_status === 'active' || subscription?.subscription_status === 'cancelling';

    const trimmed = capturedText.trim();
    if (!trimmed) {
      const hk = formatHotkey(
        activeHotkeys?.capture_selection || defaultHotkeys?.capture_selection || '',
        runtimePlatform === 'macos',
      ) || 'the Capture Selected Text hotkey';
      setSolvePhase('idle');
      if (reason === 'no_accessibility') {
        setMessage(`⚠️ Couldn't read the selection: Accessibility permission is off. Turn it on for this app, then press ${hk} again.`);
      } else if (reason === 'needs_admin') {
        setMessage(`⚠️ Couldn't read the selection: that window runs with administrator rights. Turn on Run as Administrator in Settings → App, restart, then press ${hk} again.`);
      } else {
        setMessage(`⚠️ No selected text captured. Highlight text in Lockdown Browser first, then press ${hk}.`);
      }
      return;
    }

    const models = await ensureModelConfig();
    if (!models) {
      setSolvePhase('idle');
      setMessage('❌ Could not load AI models from the server. Check your connection and try again.');
      return;
    }

    const quotaCheck = canUseAIProxy(models.free_call_limit);
    if (!quotaCheck.allowed) {
      setSolvePhase('idle');
      setMessage(`⚠️ ${quotaCheck.reason}`);
      return;
    }

    // Free user with exhausted quota but their own Gemini key
    const useBYOKey = quotaCheck.useBYOKey && aiConfig.gemini_api_key;

    let accessToken = '';
    if (!useBYOKey) {
      const SUPABASE_URL = 'https://uudwpcjxbwtszhhcgybj.supabase.co';
      const storageKey = `sb-${SUPABASE_URL.split('//')[1].split('.')[0]}-auth-token`;
      const storedSession = localStorage.getItem(storageKey);
      if (storedSession) {
        try {
          const session = JSON.parse(storedSession);
          accessToken = session.access_token || '';
        } catch {
          setSolvePhase('idle');
          setMessage('❌ Session error. Please sign in again.');
          return;
        }
      }
      if (!accessToken) {
        setSolvePhase('idle');
        setMessage('❌ Please sign in to use AI features.');
        return;
      }
    }

    const modelToUse = useBYOKey
      ? models.byo_model.id
      : (isPro ? (aiConfig.selected_model || models.default_pro_model) : models.free_model.id);
    setIsLoading(true);
    setAiResponse('');
    setSolveFlowType('text');
    setSolvePhase('asking');
    setMessage('🤖 Asking AI...');

    try {
      const prompt = buildPrompt(selectedTemplate, trimmed);
      if (useBYOKey) {
        const responseText = await invoke<string>('query_ai', {
          prompt,
          config: {
            selected_model: modelToUse,
            gemini_api_key: aiConfig.gemini_api_key || '',
            max_output_tokens: models.max_output_tokens,
          },
        });
        setAiResponse(responseText);
        setSolvePhase('idle');
        setMessage('');
        return;
      }

      type ProxyResponse = { response: string; usage?: { requests_used: number; requests_limit: number; is_paid?: boolean }; error?: string };
      const proxyResponse = await invoke<ProxyResponse>('query_ai_via_proxy', {
        prompt,
        model: modelToUse,
        accessToken,
      });

      if (proxyResponse.error) {
        throw new Error(proxyResponse.error);
      }
      setAiResponse(proxyResponse.response);
      setSolvePhase('idle');
      setMessage('');

      if (proxyResponse.usage) {
        setUsageStats(prev => prev ? {
          ...prev,
          requests_used: proxyResponse.usage!.requests_used,
        } : prev);
        // Refresh subscription for free users (lifetime_ai_calls updated)
        if (!proxyResponse.usage.is_paid && authUser?.id) {
          const updatedSub = await getUserSubscription(authUser.id);
          if (updatedSub) setSubscription(updatedSub);
        }
      }
    } catch (error) {
      setSolvePhase('error');
      setMessage(`❌ Error: ${error}`);
    } finally {
      setIsLoading(false);
    }
  };

  // Keep a stable reference for the hotkey listener.
  useEffect(() => {
    solveWithAIRef.current = solveWithAI;
    solveSelectionWithAIRef.current = solveSelectionWithAI;
  });

  const runMessageAction = (kind: MessageActionKind) => {
    switch (kind) {
      case 'add_api_key':
      case 'fix_api_key':
        openSettingsAt('models');
        break;
      case 'upgrade':
      case 'view_usage':
        openSettingsAt('account');
        break;
      case 'open_chrome':
        openChromeCdp();
        break;
      case 'download_chrome':
        invoke('open_url', { url: 'https://www.google.com/chrome/' });
        break;
      case 'sign_in':
        handleSignOut();
        break;
      case 'screen_permission':
        setup.grant('screen_recording');
        break;
      case 'accessibility_permission':
        setup.grant('accessibility');
        break;
      case 'run_as_admin_settings':
        openSettingsAt('app');
        break;
    }
  };

  // ========== AUTH LOADING STATE ==========
  if (authLoading) {
    return (
      <div className="app-container" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '100vh' }}>
        <div className="loading">
          <div className="spinner"></div>
          <p>Loading...</p>
        </div>
      </div>
    );
  }

  // ========== AUTH SCREEN (NOT LOGGED IN) ==========
  if (!authUser) {
    return <AuthScreen onAuthSuccess={handleAuthSuccess} />;
  }

  // ========== MAIN APP (LOGGED IN) ==========
  // Pro users include 'active' and 'cancelling' (still have access until period end)
  const isPaidUser = subscription?.subscription_status === 'active' || subscription?.subscription_status === 'cancelling';
  const audioLockedForFree = !!selectedTab && isAudio(selectedTab) && !isPaidUser;
  const freeCallLimit = modelConfig?.free_call_limit;
  const freeCallLimitLabel = freeCallLimit ?? '…';
  const freeCallsUsed = subscription?.lifetime_ai_calls || 0;
  const freeCallsExhausted = freeCallLimit !== undefined && freeCallsUsed >= freeCallLimit;
  const freeSitesRestricted = !modelConfig || !allowsAllDomains(modelConfig);
  const usingByoKey = !isPaidUser && !!aiConfig.gemini_api_key;
  const proRequestLimitLabel = usageStats?.requests_limit ?? modelConfig?.pro_request_limit ?? '…';
  const proAudioHoursLabel = modelConfig ? +(modelConfig.pro_audio_seconds_limit / 3600).toFixed(1) : '…';
  const proModelNames = modelConfig?.pro_models.map(m => m.name).join(', ') ?? '';
  const solveKind = !selectedTab ? null : isAudio(selectedTab) ? 'audio' : (isDisplay(selectedTab) || useScreenshot) ? 'screenshot' : 'text';
  // Saved hotkeys, or the platform defaults from Rust until they load.
  const hotkeys = activeHotkeys ?? defaultHotkeys;
  const isMacPlatform = runtimePlatform === 'macos';
  const solveHotkeyRaw = !hotkeys || !solveKind ? '' : solveKind === 'audio' ? hotkeys.audio_toggle : hotkeys[solveKind];
  const solveHotkey = formatHotkey(solveHotkeyRaw, isMacPlatform);
  const withHotkey = (label: string, hotkey?: string) =>
    hotkey ? `${label} · solve now with ${formatHotkey(hotkey, runtimePlatform === 'macos')}` : label;
  const solveActionLabel = solveKind === 'audio' ? 'Start listening / stop & solve' : solveKind === 'screenshot' ? 'Solve from screenshot' : 'Solve from text';
  const messageActions = getMessageActions(message, { isPro: isPaidUser, isMac: runtimePlatform === 'macos', cdpReady });

  return (
    <div className="app-container">
      <header className="app-header">
        <div className="header-left">
          <img src="/icon.png" alt="CrackingInterview" className="app-icon-img" />
          {/* Only Chrome tabs have a choice; displays are always Screenshot, Audio has no capture mode */}
          {selectedTab && isChromeTab(selectedTab) && (() => {
            const screenshotActive = useScreenshot;
            return (
              <div
                className={`mode-segment ${screenshotActive ? 'is-screenshot' : ''}`}
                role="radiogroup"
                aria-label="Input mode"
              >
                <span className="mode-segment-thumb" aria-hidden="true" />
                <button
                  type="button"
                  role="radio"
                  aria-checked={!screenshotActive}
                  aria-label="Content Capture"
                  className={`mode-segment-btn ${!screenshotActive ? 'active' : ''}`}
                  onClick={() => setUseScreenshot(false)}
                  disabled={isLoading}
                  title={withHotkey('Content Capture', hotkeys?.text)}
                >
                  <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
                    <path d="M14 3v5h5M9 13h6M9 17h4" />
                  </svg>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={screenshotActive}
                  aria-label="Screenshot Capture"
                  className={`mode-segment-btn ${screenshotActive ? 'active' : ''}`}
                  onClick={() => setUseScreenshot(true)}
                  disabled={isLoading}
                  title={withHotkey('Screenshot Capture', hotkeys?.screenshot)}
                >
                  <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M4 8a2 2 0 0 1 2-2h1.5l1.5-2h6l1.5 2H18a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" />
                    <circle cx="12" cy="12.5" r="3.5" />
                  </svg>
                </button>
              </div>
            );
          })()}
          {/* Always available: compares Content, Screenshot, Live audio and Selected text */}
          <ModeHelp
            isMac={isMacPlatform}
            textHotkey={hotkeys?.text}
            screenshotHotkey={hotkeys?.screenshot}
            selectionHotkey={hotkeys?.capture_selection}
            audioHotkey={hotkeys?.audio_toggle}
            isPro={isPaidUser}
          />
        </div>
        <div className="header-right">
          {/* Quota Display */}
          {subscription && (
            <span
              className="quota-badge"
              title={
                isPaidUser
                  ? `${usageStats?.requests_used ?? '?'} of ${proRequestLimitLabel} AI calls used this month${usageStats ? ` · ${(usageStats.audio_seconds_used / 3600).toFixed(1)} of ${usageStats.audio_seconds_limit / 3600} audio hours` : ''}${usageStats?.period_end ? ` · Resets ${usageStats.period_end.toLocaleDateString()}` : ''}`
                  : usingByoKey
                    ? 'Using your own Gemini API key (unlimited) · Click to manage it in AI Models'
                    : `${freeCallsUsed} of ${freeCallLimitLabel} lifetime free calls used`
              }
              {...(!isPaidUser && {
                role: 'button',
                tabIndex: 0,
                style: { cursor: 'pointer' },
                onClick: handleOpenSettings,
                onKeyDown: (e: React.KeyboardEvent) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleOpenSettings();
                  }
                },
              })}
            >
              {isPaidUser ? (
                <>📊 {usageStats ? <>{usageStats.requests_used}/{usageStats.requests_limit} · 🎧 {(usageStats.audio_seconds_used / 3600).toFixed(1)}/{usageStats.audio_seconds_limit / 3600}h</> : '...'}</>
              ) : usingByoKey ? (
                <>🔑 BYO Key</>
              ) : (
                <>🎁 {freeCallsUsed}/{freeCallLimitLabel} calls</>
              )}
            </span>
          )}
          {setup.oneTimeMissing > 0 && (
            <button
              className="setup-badge"
              onClick={handleShowSetup}
              title="Some setup steps are missing. Click to see them."
            >
              ⚠ Setup {setup.steps.filter(s => s.done).length}/{setup.steps.length}
            </button>
          )}
          {/* Chrome status as an icon: green dot = connected, grey = click to open */}
          {cdpReady ? (
            <span
              className="chrome-status is-ready"
              role="img"
              aria-label="Chrome Ready"
              title={
                chromeConnectionMode === 'user'
                  ? 'Chrome Ready · Connected to your existing Chrome browser'
                  : 'Chrome Ready · Connected to a Chrome window opened by this app'
              }
            >
              <svg className="chrome-logo" viewBox="0 0 48 48" width="18" height="18" aria-hidden="true">
                <circle cx="24" cy="24" r="12" fill="#fff"/>
                <path d="M24,12H44.78a24,24,0,0,0-41.56.003L13.61,30l.01-.002A12,12,0,0,1,24,12Z" fill="#EA4335"/>
                <circle cx="24" cy="24" r="9.5" fill="#1a73e8"/>
                <path d="M34.39,30L24,48A24,24,0,0,0,44.78,12H24l-.003.009A12,12,0,0,1,34.39,30Z" fill="#FBBC04"/>
                <path d="M13.61,30L3.22,12.01A24,24,0,0,0,24,48L34.39,30l-.007-.007A12,12,0,0,1,13.61,30Z" fill="#34A853"/>
              </svg>
              <span className="chrome-status-dot" />
            </span>
          ) : (
            <button
              className={`chrome-status is-off${isOpeningChrome ? ' is-opening' : ''}`}
              onClick={openChromeCdp}
              disabled={isOpeningChrome}
              aria-label="Open Chrome"
              title={isOpeningChrome ? 'Opening Chrome… check Chrome for a permission dialog' : 'Chrome not connected · Click to open Chrome'}
            >
              <svg className="chrome-logo" viewBox="0 0 48 48" width="18" height="18" aria-hidden="true">
                <circle cx="24" cy="24" r="12" fill="#fff"/>
                <path d="M24,12H44.78a24,24,0,0,0-41.56.003L13.61,30l.01-.002A12,12,0,0,1,24,12Z" fill="#EA4335"/>
                <circle cx="24" cy="24" r="9.5" fill="#1a73e8"/>
                <path d="M34.39,30L24,48A24,24,0,0,0,44.78,12H24l-.003.009A12,12,0,0,1,34.39,30Z" fill="#FBBC04"/>
                <path d="M13.61,30L3.22,12.01A24,24,0,0,0,24,48L34.39,30l-.007-.007A12,12,0,0,1,13.61,30Z" fill="#34A853"/>
              </svg>
              <span className="chrome-status-dot" />
            </button>
          )}
          <button 
            onClick={handleOpenSettings}
            className="settings-btn"
          >
            ⚙️
          </button>
        </div>
      </header>

      <div className="top-bar">
        <div className="input-source-container">
          <label>Input Source</label>
          <div className="input-with-refresh">
            <TabDropdown
              sources={allSources}
              selectedSource={selectedTab}
              onSelect={(source) => {
                const wasAudio = selectedTab && isAudio(selectedTab);
                const nowAudio = isAudio(source);
                
                setSelectedTab(source);
                const rawTitle = isAudio(source) ? source.name : isDisplay(source) ? source.name : (source.title?.trim() || (source as any).url || 'Unknown');
                const titleDiv = document.createElement('div');
                titleDiv.innerHTML = rawTitle;
                const title = titleDiv.textContent || titleDiv.innerText || rawTitle;
                // Free users: tell them up front instead of waiting for them to press Record
                setMessage(nowAudio && !isPaidUser ? AUDIO_PRO_MESSAGE : `Selected: ${title}`);

                // The Audio prompt is applied when a Pro user starts listening (toggleAudioRecording),
                // not on select. Pro users get audio capture warmed up so the start is instant.
                if (nowAudio && !wasAudio) {
                  if (isPaidUser) {
                    invoke('warm_audio_capture').catch(() => {});
                  }
                }
                // Restore previous prompt when switching away from Audio
                else if (wasAudio && !nowAudio) {
                  if (previousTemplateRef.current && previousTemplateRef.current !== PromptTemplate.VerbalInterviewAudio) {
                    setSelectedTemplate(previousTemplateRef.current);
                    localStorage.setItem('prompt_template', previousTemplateRef.current);
                  }
                  previousTemplateRef.current = null;
                  invoke('cooldown_audio_capture').catch(() => {});
                }
                // Warning: if selecting non-audio source while Audio prompt is active
                else if (!nowAudio && selectedTemplate === PromptTemplate.VerbalInterviewAudio) {
                  setShowAudioPromptWarning(true);
                }
              }}
              disabled={false}
              onOpen={refreshChromeTabsQuietly}
              chromeConnected={cdpReady}
              isPro={isPaidUser}
              onOpenChrome={openChromeCdp}
            />
            <button
              onClick={fetchTabs}
              className={`refresh-btn ${isRefreshing ? 'refreshing' : ''}`}
              title="Refresh Input Sources"
              disabled={isRefreshing}
            >
              🔄
            </button>
            <button 
              onClick={() => solveWithAI('auto')}
              disabled={isLoading || !selectedTab || audioLockedForFree}
              className="solve-button"
              title={audioLockedForFree ? 'Audio input requires Pro subscription' : solveHotkey ? `${solveActionLabel} (${solveHotkey})` : undefined}
              aria-keyshortcuts={solveHotkeyRaw || undefined}
            >
              {/* Every label is stacked in one grid cell; only the current one is visible.
                  The button is as wide as the widest label, so its size never changes. */}
              <span className="solve-button-labels">
                {([
                  { key: 'solve', text: `${selectedTab && (isDisplay(selectedTab) || useScreenshot) ? '📸' : '📝'} Solve`, hotkey: hotkeys?.[selectedTab && (isDisplay(selectedTab) || useScreenshot) ? 'screenshot' : 'text'] },
                  { key: 'listen', text: '🎧 Listen', hotkey: hotkeys?.audio_toggle },
                  { key: 'stop', text: '⏹️ Stop & Solve', hotkey: undefined },
                ] as const).map(v => {
                  const current = selectedTab && isAudio(selectedTab) ? (isRecordingAudio ? 'stop' : 'listen') : 'solve';
                  const showHotkey = !!v.hotkey && !(v.key === 'listen' && audioLockedForFree);
                  return (
                    <span key={v.key} className={`solve-button-label ${v.key === current ? '' : 'is-hidden'}`} aria-hidden={v.key !== current}>
                      {v.text}
                      {showHotkey && (
                        <HotkeyKeys hotkey={v.hotkey!} isMac={isMacPlatform} size="compact" className="solve-button-hotkey" />
                      )}
                    </span>
                  );
                })}
              </span>
            </button>
          </div>
        </div>

      </div>

      {isRecordingAudio && !isLiveTranscribing && (
        <div className="message-box" style={{ margin: '0 20px 12px 20px' }}>
          🎧 Listening to system audio… <strong>{audioSeconds}s</strong> (press Stop & Solve / Audio hotkey to send)
        </div>
      )}

      {isLiveTranscribing && (
        <div style={{ margin: '0 20px 12px 20px' }}>
          <LiveTranscript
            interimText={liveTranscriptInterim}
            finalText={liveTranscriptFinal}
            isTranscribing={isLiveTranscribing}
            silenceCountdown={silenceCountdown}
          />
        </div>
      )}

      {conversationHistory.length > 0 && (
        <div className="conversation-controls" style={{ margin: '0 20px 8px 20px', display: 'flex', gap: '8px', alignItems: 'center' }}>
          <span style={{ fontSize: '12px', color: '#888' }}>
            {Math.floor(conversationHistory.filter(m => m.role === 'user').length)} exchange{conversationHistory.filter(m => m.role === 'user').length !== 1 ? 's' : ''} in this session
          </span>
          <button
            onClick={clearConversationHistory}
            className="new-session-btn"
            title="Clear conversation and start fresh"
          >
            New Session
          </button>
        </div>
      )}

      <div className="content" ref={contentScrollRef}>
        <div className="main-section">
          
          {setup.showCard && (
            <SetupChecklist
              variant="card"
              {...setupChecklistProps}
              onHide={setup.hide}
            />
          )}

          {announcement && showAnnouncement && (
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
                  onClick={() => { announcementDismissedRef.current = true; setShowAnnouncement(false); }}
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
          )}

          {/* Progress stepper during solve flow (2 steps only — disappears when AI responds) */}
          {solvePhase !== 'idle' && solvePhase !== 'error' && isLoading && !isRecordingAudio && (
            <div className="solve-stepper">
              {(() => {
                type Step = { label: string; icon: string; key: string };
                let steps: Step[];
                if (solveFlowType === 'audio') {
                  steps = [
                    { label: 'Listen', icon: '🎧', key: 'audio' },
                    { label: 'Asking AI', icon: '🤖', key: 'asking' },
                  ];
                } else if (solveFlowType === 'screenshot') {
                  steps = [
                    { label: 'Screenshot', icon: '📸', key: 'screenshot' },
                    { label: 'Asking AI', icon: '🤖', key: 'asking' },
                  ];
                } else {
                  steps = [
                    { label: 'Extract', icon: '📝', key: 'extract' },
                    { label: 'Asking AI', icon: '🤖', key: 'asking' },
                  ];
                }

                const phaseOrder = ['extract', 'screenshot', 'capture', 'audio', 'asking'];
                const currentIdx = phaseOrder.indexOf(solvePhase);

                const modelName = (() => {
                  if (!modelConfig) return '';
                  if (!isPaidUser) {
                    return usingByoKey ? modelConfig.byo_model.name : modelConfig.free_model.name;
                  }
                  const found = modelConfig.pro_models.find(m => m.id === aiConfig.selected_model);
                  return found ? found.name : aiConfig.selected_model;
                })();
                const promptLabel = getTemplateLabel(selectedTemplate);

                return (
                  <>
                    <div className="stepper-track">
                      {steps.map((step, i) => {
                        const stepIdx = phaseOrder.indexOf(step.key);
                        const isActive = step.key === solvePhase || 
                          (step.key === 'screenshot' && (solvePhase === 'capture' || solvePhase === 'screenshot'));
                        const isCompleted = stepIdx < currentIdx && stepIdx >= 0;
                        return (
                          <div key={step.key} className="stepper-item-wrapper">
                            {i > 0 && (
                              <div className={`stepper-connector ${isCompleted || isActive ? 'active' : ''}`} />
                            )}
                            <div className={`stepper-step ${isActive ? 'active' : ''} ${isCompleted ? 'completed' : ''}`}>
                              <span className="stepper-icon">{step.icon}</span>
                              <span className="stepper-label">{step.label}</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    {solvePhase === 'asking' && (
                      <div className="stepper-info">
                        {modelName && (
                          <>
                            <span className="stepper-info-model">🧠 {modelName}</span>
                            <span className="stepper-info-divider">·</span>
                          </>
                        )}
                        <span className="stepper-info-prompt">📋 {promptLabel}</span>
                      </div>
                    )}
                  </>
                );
              })()}
            </div>
          )}

          {/* Non-stepper messages (errors, status messages outside solve flow) */}
          {message && !isRecordingAudio && (solvePhase === 'idle' || solvePhase === 'error') && (
            <div className="message-box">
              {message}
              {messageActions.length > 0 && (
                <div className="message-actions">
                  {messageActions.map(kind => (
                    <button key={kind} className="message-action-btn" onClick={() => runMessageAction(kind)}>
                      {MESSAGE_ACTION_LABELS[kind]}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {conversationHistory.length > 1 && selectedTab && isAudio(selectedTab) ? (
            <div className="conversation-view">
              {(() => {
                const visible = conversationHistory.filter(msg => msg.role !== 'system');
                // Group into Q&A pairs (user + assistant), reverse so newest is on top
                // pairIndex maps to displayTranscripts index (0-based)
                const pairs: Array<{ messages: typeof visible; transcriptIdx: number }> = [];
                let userCount = 0;
                for (let i = 0; i < visible.length; i += 2) {
                  pairs.push({ messages: visible.slice(i, i + 2), transcriptIdx: userCount });
                  userCount++;
                }
                pairs.reverse();
                return pairs.map((pair, pairIdx) => (
                  <div key={pairIdx} className="conversation-pair">
                    {pairIdx === 0 && <div className="conversation-latest-badge">Latest</div>}
                    {pair.messages.map((msg, msgIdx) => (
                      <div key={msgIdx} className={`conversation-msg conversation-msg-${msg.role}`}>
                        <div className="conversation-msg-label">
                          {msg.role === 'user' ? '🎤 Interviewer' : '🤖 AI'}
                        </div>
                        {msg.role === 'assistant' ? (
                          <AIResponseDisplay response={msg.content} language={codeLanguage} />
                        ) : (
                          <div className="conversation-msg-text">
                            {displayTranscripts[pair.transcriptIdx] || msg.content}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                ));
              })()}
            </div>
          ) : (
            <AIResponseDisplay 
              response={aiResponse}
              language={codeLanguage}
            />
          )}
        </div>
      </div>


      {showSettings && (
        <div className="modal-overlay" onClick={handleCloseSettings}>
          <div className="modal-content settings-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>⚙️ Settings</h2>
              <button onClick={handleCloseSettings} className="close-btn">✕</button>
            </div>

            <div className="settings-tabs">
              <button 
                className={`tab-btn ${settingsTab === 'account' ? 'active' : ''}`}
                onClick={() => setSettingsTab('account')}
              >
                👤 Account
              </button>
              <button 
                className={`tab-btn ${settingsTab === 'models' ? 'active' : ''}`}
                onClick={() => setSettingsTab('models')}
              >
                🤖 AI Models
              </button>
              <button 
                className={`tab-btn ${settingsTab === 'prompts' ? 'active' : ''}`}
                onClick={() => {
                  setSettingsTab('prompts');
                  setPromptEditMode('list');
                }}
              >
                📝 Prompts
              </button>
              <button 
                className={`tab-btn ${settingsTab === 'hotkeys' ? 'active' : ''}`}
                onClick={() => setSettingsTab('hotkeys')}
              >
                ⌨️ HotKeys
              </button>
              <button 
                className={`tab-btn ${settingsTab === 'app' ? 'active' : ''}`}
                onClick={() => setSettingsTab('app')}
              >
                🖥️ App
              </button>
            </div>
            
            <div className="modal-body">
              {settingsTab === 'account' && (
                <>
                  <div className="account-section">
                    <div className="account-info">
                      <div className="account-avatar">
                        {authUser?.email?.charAt(0).toUpperCase() || '?'}
                      </div>
                      <div className="account-details">
                        <div className="account-email">{authUser?.email}</div>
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
                      {(() => {
                        const pct = isPaidUser && usageStats
                          ? Math.min(100, (usageStats.requests_used / usageStats.requests_limit) * 100)
                          : freeCallLimit ? Math.min(100, (freeCallsUsed / freeCallLimit) * 100) : 0;
                        const barColor = pct < 50
                          ? `linear-gradient(90deg, #4caf50, #66bb6a)`
                          : pct < 80
                            ? `linear-gradient(90deg, #66bb6a, #ffc107)`
                            : `linear-gradient(90deg, #ff9800, #f44336)`;
                        return (
                          <div
                            className="usage-bar"
                            style={{ width: `${pct}%`, background: barColor }}
                          />
                        );
                      })()}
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

                  {isPaidUser && usageStats && (
                    <div className="form-group">
                      <label>Live Audio Listening This Month:</label>
                      <div className="usage-bar-container">
                        {(() => {
                          const pct = Math.min(100, (usageStats.audio_seconds_used / usageStats.audio_seconds_limit) * 100);
                          const barColor = pct < 50
                            ? `linear-gradient(90deg, #4caf50, #66bb6a)`
                            : pct < 80
                              ? `linear-gradient(90deg, #66bb6a, #ffc107)`
                              : `linear-gradient(90deg, #ff9800, #f44336)`;
                          return (
                            <div
                              className="usage-bar"
                              style={{ width: `${pct}%`, background: barColor }}
                            />
                          );
                        })()}
                      </div>
                      <div className="usage-text">
                        <span>{(usageStats.audio_seconds_used / 3600).toFixed(1)} / {usageStats.audio_seconds_limit / 3600} hours</span>
                        <span className="usage-reset">Resets {usageStats.period_end?.toLocaleDateString()}</span>
                      </div>
                    </div>
                  )}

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
                        onClick={handleSubscribe}
                        disabled={isSubscribing}
                      >
                        {isSubscribing ? '⏳ Loading...' : '💳 Subscribe to Pro'}
                      </button>
                    </div>
                  )}

                  {isPaidUser && subscription?.stripe_customer_id && (
                    <div className="manage-subscription">
                      <button 
                        className="action-btn secondary"
                        style={{ width: '100%' }}
                        onClick={async () => {
                          try {
                            setMessage('Opening billing portal...');
                            const portalUrl = await invoke<string>('create_billing_portal_session', {
                              customerId: subscription.stripe_customer_id
                            });
                            // Open in external browser
                            await invoke('open_external_url', { url: portalUrl });
                            setMessage('✅ Billing portal opened in browser');
                          } catch (e) {
                            setMessage(`❌ Failed to open billing portal: ${e}`);
                          }
                        }}
                      >
                        📋 Manage Subscription
                      </button>
                    </div>
                  )}

                  <div className="sign-out-section">
                    <button 
                      className="action-btn secondary"
                      onClick={handleSignOut}
                      style={{ width: '100%', marginTop: '20px' }}
                    >
                      🚪 Sign Out
                    </button>
                  </div>
                </>
              )}

              {settingsTab === 'models' && (
                <>
                  <div className="form-group">
                    <label>AI Model:</label>
                    {isPaidUser ? (
                      <select 
                        value={aiConfig.selected_model}
                        onChange={(e) => setAiConfig({...aiConfig, selected_model: e.target.value})}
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
                    <div className="form-group" style={{ marginTop: '16px', padding: '16px', backgroundColor: '#f0f9ff', borderRadius: '8px', border: '1px solid #0ea5e9' }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px', color: '#0369a1', fontWeight: 600 }}>
                        🔑 Bring Your Own API Key
                        {aiConfig.gemini_api_key && <span style={{ color: '#16a34a', fontSize: '12px' }}>✓ Active</span>}
                      </label>
                      <p style={{ fontSize: '12px', color: '#64748b', marginBottom: '12px' }}>
                        {freeCallsExhausted
                          ? <>Your {freeCallLimitLabel} free tries are used. Add your own Gemini API key to continue using AI{freeSitesRestricted ? ' (with same domain restrictions)' : ''}.</>
                          : aiConfig.gemini_api_key
                            ? 'A saved Gemini API key is used instead of your free tries (nothing is counted against them). Remove it to use your free tries again.'
                            : 'Optional: add your own Gemini API key to use AI with your own quota. While a key is saved, your free tries are not used.'}
                      </p>
                      <div style={{ display: 'flex', gap: '8px', marginBottom: '8px' }}>
                        <input
                          type="password"
                          value={byoKeyDraft}
                          onChange={(e) => { setByoKeyDraft(e.target.value); setByoKeyError(''); }}
                          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleSaveByoKey(); } }}
                          placeholder={aiConfig.gemini_api_key
                            ? `Saved key ••••${aiConfig.gemini_api_key.slice(-4)} · paste a new key to replace`
                            : 'Paste your Gemini API key'}
                          className="input-field"
                          style={{ flex: 1, margin: 0 }}
                          disabled={byoKeyVerifying}
                        />
                        <button
                          className="action-btn primary"
                          onClick={handleSaveByoKey}
                          disabled={!byoKeyDraft.trim() || byoKeyVerifying}
                          style={{ whiteSpace: 'nowrap' }}
                        >
                          {byoKeyVerifying ? '⏳ Verifying…' : 'Save & Verify'}
                        </button>
                        {aiConfig.gemini_api_key && !byoKeyDraft && (
                          <button
                            className="action-btn"
                            onClick={handleRemoveByoKey}
                            disabled={byoKeyVerifying}
                            style={{ whiteSpace: 'nowrap' }}
                          >
                            Remove
                          </button>
                        )}
                      </div>
                      {byoKeyError && (
                        <p style={{ fontSize: '12px', color: '#dc2626', margin: '0 0 8px 0', whiteSpace: 'pre-wrap' }}>
                          {byoKeyError}
                        </p>
                      )}
                      <button 
                        onClick={() => invoke('open_url', { url: 'https://aistudio.google.com/app/apikey' })}
                        style={{ 
                          background: 'none', 
                          border: 'none', 
                          padding: 0, 
                          fontSize: '12px', 
                          color: '#0ea5e9', 
                          cursor: 'pointer',
                          textDecoration: 'underline'
                        }}
                      >
                        🔗 Get a free API key from Google AI Studio
                      </button>
                      {aiConfig.gemini_api_key && (
                        <p style={{ fontSize: '11px', color: '#16a34a', marginTop: '8px' }}>
                          ✓ Using {modelConfig?.byo_model.name ?? 'the free-tier model'} with your own key.{freeSitesRestricted ? ' Domain restrictions still apply.' : ''}
                        </p>
                      )}
                    </div>
                  )}

                  {!isPaidUser && (
                    <div className="info-note" style={{ marginTop: '16px' }}>
                      <h4 style={{ marginBottom: '8px' }}>🔒 Free Tier Limitations</h4>
                      <ul style={{ fontSize: '13px', margin: 0, paddingLeft: '20px' }}>
                        {modelConfig && (
                          <li>{usingByoKey
                            ? `${modelConfig.byo_model.name} (with your API key)`
                            : `${modelConfig.free_model.name} model only`}</li>
                        )}
                        {freeCallLimit !== undefined && (
                          <li>{freeCallsExhausted
                            ? (aiConfig.gemini_api_key ? 'Unlimited with your API key' : `${freeCallLimit} lifetime AI requests + Your own Gemini API key`)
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
                        onClick={handleSubscribe}
                        disabled={isSubscribing}
                      >
                        {isSubscribing ? '⏳ Loading...' : '🚀 Upgrade to Pro'}
                      </button>
                    </div>
                  )}

                  {isPaidUser && (
                    <div className="info-note" style={{ marginTop: '16px' }}>
                      <h4 style={{ marginBottom: '8px' }}>✨ Pro Features</h4>
                      <ul style={{ fontSize: '13px', margin: 0, paddingLeft: '20px' }}>
                        <li>Stealth Mode (hidden hotkeys and window)</li>
                        <li>{modelConfig ? `All ${modelConfig.pro_models.length} premium AI models` : 'All premium AI models'}</li>
                        <li>{proRequestLimitLabel} requests per month</li>
                        <li>Audio input with transcription</li>
                      </ul>
                    </div>
                  )}

                </>
              )}

              {settingsTab === 'prompts' && (
                <>
                  {promptEditMode === 'list' ? (
                    <PromptListView
                      key={`prompt-list-${promptSyncVersion}`}
                      selectedTemplate={selectedTemplate}
                      onSelectTemplate={(id: string) => {
                        setSelectedTemplate(id);
                        localStorage.setItem('prompt_template', id);
                      }}
                      onEditPrompt={(id: string) => {
                        setEditingPromptId(id);
                        setPromptEditMode('edit');
                      }}
                      isPro={subscription?.subscription_status === 'active' || subscription?.subscription_status === 'cancelling'}
                      interviewLanguage={interviewLanguage}
                      onInterviewLanguageChange={(langCode: string) => {
                        setInterviewLanguage(langCode);
                        localStorage.setItem('interview_language', langCode);
                      }}
                      onOpenDocuments={async () => { await refreshDocumentPlaceholders(); setShowDocumentManager(true); }}
                      onOpenVariables={async () => { await refreshDocumentPlaceholders(); setShowVariablesManager(true); }}
                      documents={documentPlaceholders}
                      variablesVersion={variablesVersion}
                      onCreateWithAI={(name: string) => setBuilderPromptName(name)}
                      aiCostNotice={builderCostNotice({
                        isPro,
                        hasByoKey: !isPro && !!aiConfig.gemini_api_key,
                        lifetimeUsed: subscription?.lifetime_ai_calls || 0,
                        freeLimit: modelConfig?.free_call_limit ?? 0,
                      })}
                      aiBlockedMessage={builderBlockedMessage()}
                    />
                  ) : (
                    <>
                      <PromptEditor
                        key={editingPromptId}
                        currentTemplateId={editingPromptId || PromptTemplate.AlgorithmOptimal}
                        aiNotes={notesForPrompt(aiNotesState, editingPromptId)}
                        onCancel={() => {
                          setPromptEditMode('list');
                          setEditingPromptId(null);
                          setAiNotesState(null);
                        }}
                      />
                    </>
                  )}
                </>
              )}

              {settingsTab === 'hotkeys' && (
                <HotkeysSettingsTab
                  draft={hotkeysDraft}
                  onDraftChange={setHotkeysDraft}
                  platform={runtimePlatform}
                  defaults={defaultHotkeys}
                  status={hotkeysStatus}
                  onSave={saveHotkeys}
                  onReset={resetHotkeys}
                />
              )}

              {settingsTab === 'app' && (
                <AppSettingsTab
                  windowOpacity={windowOpacity}
                  onOpacityChange={handleOpacityChange}
                  theme={theme}
                  onThemeChange={handleThemeChange}
                  isPro={isPro}
                  stealthMode={stealthMode}
                  onStealthModeChange={handleStealthModeChange}
                  hotkeySwallowingActive={!!stealthStatus?.swallowing_active}
                  isMac={runtimePlatform === 'macos'}
                  isWindows={runtimePlatform === 'windows'}
                  runAsAdmin={adminStatus.run_as_admin}
                  isElevated={adminStatus.is_elevated}
                  adminRestartStatus={adminRestartStatus}
                  onRunAsAdminChange={handleRunAsAdminChange}
                  onRestartNow={handleRestartNow}
                  onRequestAccessibility={handleRequestAccessibility}
                  onRefreshStealthStatus={handleRefreshStealthStatus}
                  setupChecklist={setupChecklistProps}
                />
              )}
            </div>
          </div>
        </div>
      )}

      {builderPromptName !== null && (
        <PromptBuilderDialog
          promptName={builderPromptName}
          costNotice={builderCostNotice({
            isPro,
            hasByoKey: !isPro && !!aiConfig.gemini_api_key,
            lifetimeUsed: subscription?.lifetime_ai_calls || 0,
            freeLimit: modelConfig?.free_call_limit ?? 0,
          })}
          isPro={isPro}
          createTransport={createBuilderTransport}
          knownNames={{
            variableNames: getVariables().map(v => v.name),
            documentNames: documentPlaceholders.map(d => d.name),
          }}
          onClose={() => setBuilderPromptName(null)}
          onCreated={({ id, notes }) => {
            setBuilderPromptName(null);
            setAiNotesState({ id, notes });
            setEditingPromptId(id);
            setPromptEditMode('edit');
            // The dialog lives at the root and survives Settings closing: make sure the editor is visible.
            if (showSettings) setSettingsTab('prompts');
            else void openSettingsAt('prompts');
          }}
        />
      )}

      {showVariablesManager && (
        <VariablesManager
          onClose={() => setShowVariablesManager(false)}
          onSaved={() => setVariablesVersion(v => v + 1)}
          documentNames={documentPlaceholders.map(p => p.name)}
        />
      )}

      {/* Audio Prompt Warning Dialog */}
      {showDocumentManager && (
        <DocumentManager
          onClose={() => setShowDocumentManager(false)}
          existingPlaceholders={documentPlaceholders}
          variableNames={getVariables().map(v => v.name)}
          onSaved={(saved) => {
            setDocumentPlaceholders(saved);
            const forPrompts: StoredDocPlaceholder[] = saved.map(p => ({
              name: p.name,
              extractedText: p.extracted_text,
            }));
            localStorage.setItem('document_placeholders', JSON.stringify(forPrompts));
          }}
        />
      )}

      {showAudioPromptWarning && (
        <div className="dialog-overlay" onClick={() => setShowAudioPromptWarning(false)}>
          <div className="dialog-box" onClick={(e) => e.stopPropagation()}>
            <h3>⚠️ Audio Prompt Selected</h3>
            <p>
              You have selected a non-audio input source, but the "Verbal Interview (Audio)" prompt is currently active.
            </p>
            <p>
              Please change your prompt in the <strong>Settings → Prompts</strong> tab to match your input source.
            </p>
            <div className="dialog-actions">
              <button onClick={() => setShowAudioPromptWarning(false)} className="dialog-btn confirm">
                OK
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
