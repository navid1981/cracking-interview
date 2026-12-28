import { useState, useEffect, useRef, useMemo } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import PromptBuilderDialog from './components/PromptBuilderDialog';
import { createProxyTransport, createDirectTransport, BuilderTransport } from './services/promptBuilder';
import { costNotice as builderCostNotice, notesForPrompt } from './services/newPromptRules';
import VariablesManager from './components/VariablesManager';
import { ensureSeeded, getVariables, getChosenValues, setChosenValue, effectiveValues, getInterviewLanguagePick } from './services/variables';
import { interviewLanguageCode } from './services/interviewLanguages';
import DocumentManager, { DocumentPlaceholder } from './components/DocumentManager';
import AuthScreen from './components/AuthScreen';
import SetupChecklist from './components/SetupChecklist';
import { useSetupStatus } from './hooks/useSetupStatus';
import { useKeyboardInputMode } from './hooks/useKeyboardInputMode';
import { scheduleSessionSnapshot, fetchRestoredSessionSnapshot } from './services/recoveryState';
import { startPromptStateSync } from './services/promptStateSync';
import AppSettingsTab from './components/settings/AppSettingsTab';
import StealthPreview from './components/StealthPreview';
import { isProStatus, useSubscription } from './hooks/useSubscription';
import { useAuth, type SignedInInfo } from './hooks/useAuth';
import AccountSettingsTab from './components/settings/AccountSettingsTab';
import ModelsSettingsTab from './components/settings/ModelsSettingsTab';
import PromptsSettingsTab from './components/settings/PromptsSettingsTab';
import HotkeysSettingsTab from './components/settings/HotkeysSettingsTab';
import AppHeader from './components/main/AppHeader';
import SourceBar from './components/main/SourceBar';
import ListeningStrip from './components/main/ListeningStrip';
import AnnouncementCard, { type Announcement } from './components/main/AnnouncementCard';
import SolveProgress from './components/main/SolveProgress';
import StatusMessage from './components/main/StatusMessage';
import ResponseArea from './components/main/ResponseArea';
import SettingsModal, { type SettingsTab } from './components/main/SettingsModal';
import UpdateDialog from './components/UpdateDialog';
import { CHECK_FAILED, SIGN_IN_TO_CHECK, updateStateFromResponse, isCurrentCheck, type UpdateState } from './services/updateCheck';
import { GUIDE_URL, SUPPORT_EMAIL, WEBSITE_URL } from './services/appLinks';
import AboutDialog from './components/AboutDialog';
import { getMessageActions, MessageActionKind } from './services/messageActions';
import { HotkeysConfig, formatHotkey } from './services/hotkeys';
import { TabExtraction, MAX_QUESTION_IMAGES, needsTabScreenshot, isWhiteboard } from './services/tabExtraction';
import { buildPrompt, getAllTemplates, getConversationPrompts, promptMentionsInterviewLanguage, normalizeTemplateId, StoredDocPlaceholder } from './services/prompts';
import { 
  createCheckoutSession,
  logAudioUsage,
  UserSubscription,
  EDGE_FUNCTION_URL,
  SUPABASE_API_KEY,
} from './services/supabase';
import { ModelConfig, loadCachedModels, fetchRemoteModelConfig, allowsAllDomains, isFreeTierUrlAllowed } from './services/modelConfig';
import packageJson from '../package.json';
import {
  type AudioSource, type ChromeTab, type DisplayInfo, type InputSource,
  isDisplay, isChromeTab, isAudio, decodeHtmlEntities, pickDefaultSource, activeTabForSelection, CHROME_HIDDEN_MESSAGE,
} from './services/inputSources';
import { getStoredAccessToken } from './services/sessionToken';
import { trimConversationHistory, withCurrentSystemPrompt } from './services/conversationHistory';
import { checkProxyQuota } from './services/proxyQuota';
import { stealthSyncAction } from './services/stealthPolicy';
import { claimFinish, interviewLanguageTip, maxSessionSecsArg } from './services/liveAudio';
import {
  appendToQueue,
  cancelConversationStream,
  historyAfterAnswer,
  newRequestId,
  setStreamingEnabled,
  requestLiveAnswer,
  streamingEnabled,
} from './services/liveAnswerStream';
import './App.css';

// Matches the "requires pro subscription" rule in messageActions, which adds the Upgrade button.
const AUDIO_PRO_MESSAGE = '⚠️ Audio input requires Pro subscription.';

interface AIConfig {
  selected_model: string;
  gemini_api_key?: string;  // BYO API key for free users who exhausted tries
}

function App() {
  useKeyboardInputMode();

  // ========== AUTH STATE ==========
  const auth = useAuth({ onSignedIn: (info) => handleSignedIn(info), onSignedOut: () => handleSignedOut() });
  const { authUser, authUserIdRef, authLoading } = auth;
  const subs = useSubscription({ authUserIdRef, getModelConfig: () => ensureModelConfig() });
  const { subscription, subscriptionRef, usageStats, setUsageStats } = subs;
  const [isSubscribing, setIsSubscribing] = useState(false);
  const [announcement, setAnnouncement] = useState<Announcement | null>(null);
  const [showAnnouncement, setShowAnnouncement] = useState(true);
  const announcementDismissedRef = useRef(false);
  // Live Audio: hint shown under the transcript when the prompt lacks {INTERVIEW_LANGUAGE}.
  const [languageTip, setLanguageTip] = useState<string | null>(null);
  const [modelConfig, setModelConfig] = useState<ModelConfig | null>(loadCachedModels);
  const modelConfigRef = useRef<ModelConfig | null>(modelConfig);
  useEffect(() => { modelConfigRef.current = modelConfig; }, [modelConfig]);

  // ========== APP STATE ==========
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

  // Latest aiConfig for handlers reached through once-registered listeners (e.g. the audio hotkey).
  const aiConfigRef = useRef(aiConfig);
  aiConfigRef.current = aiConfig;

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
  const [showStealthPreview, setShowStealthPreview] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('models');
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
  // Variables and uploaded documents for the Prompt Editor's placeholder chips / status.
  const placeholderContext = useMemo(() => {
    const effective = effectiveValues(getVariables(), getChosenValues());
    return {
      variables: getVariables().map(v => ({ name: v.name, value: effective[v.name] ?? '' })),
      documents: documentPlaceholders.map(d => ({ name: d.name, fileName: d.file_name })),
      interviewLanguage: getInterviewLanguagePick(),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [variablesVersion, documentPlaceholders]);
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

  const isPro = subs.isPro;

  // Ensure Stealth Mode is strictly disabled and unswitchable for non-Pro users.
  // For Pro users, default Stealth Mode to ON. Decided only once the plan is known (before sign-in every user looks free). Free users always send
  // "off" to the native side, which may still hold stealth from an earlier session.
  useEffect(() => {
    if (authLoading) return;

    const action = stealthSyncAction({
      planKnown: !!subscription,
      isPro,
      stealthMode,
      proDefaultApplied: !!localStorage.getItem('pro_stealth_default_applied'),
    });
    if (action.kind === 'force_off') {
      if (stealthMode) {
        setStealthMode(false);
        localStorage.setItem('stealth_mode', 'false');
      }
      invoke('set_stealth_mode', { enabled: false }).catch(() => {});
      localStorage.removeItem('pro_stealth_default_applied');
    } else if (action.kind === 'pro_default_on') {
      // Pro user: default Stealth Mode switch to ON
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
    } else if (action.kind === 'sync') {
      // Pro: the native side may hold a different saved state; apply the user's choice.
      invoke('set_stealth_mode', { enabled: action.enabled })
        .then(() => invoke('get_stealth_status'))
        .then(status => setStealthStatus(status as any))
        .catch(() => {});
    }
  }, [authLoading, isPro, !!subscription]);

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
  // Streamed Live Audio answer in progress: question + growing text (the final text goes to aiResponse).
  const [streamingAnswer, setStreamingAnswer] = useState('');
  const [streamingQuestion, setStreamingQuestion] = useState('');
  const [isStreamingAnswer, setIsStreamingAnswer] = useState(false);
  const [streamingFailed, setStreamingFailed] = useState(false); // failed answer: question + partial stay visible
  const streamingFrameRef = useRef<number | null>(null); // requestAnimationFrame batching of streamingAnswer
  // Request id of the answer that is arriving; results/deltas for any other id are ignored.
  const currentStreamIdRef = useRef<string | null>(null);
  // At most one transcript waiting while an answer streams.
  const queuedTranscriptRef = useRef<string | null>(null);
  const sendTranscriptToAIRef = useRef<((transcript: string) => Promise<void>) | null>(null);
  const [streamLiveAnswers, setStreamLiveAnswers] = useState(() => streamingEnabled());
  const [silenceCountdown, setSilenceCountdown] = useState<number | null>(null);
  const silenceTimerRef = useRef<number | null>(null);
  const lastTranscriptTimeRef = useRef<number>(0);
  const isLiveTranscribingRef = useRef(false);
  const liveTranscriptFinalRef = useRef('');
  // Set from server config (`audio_session_max_seconds`) and remaining quota when a session starts
  const sessionMaxSecondsRef = useRef(Infinity);
  // Latest stopLiveTranscription, for the once-registered native error listener.
  const stopLiveTranscriptionRef = useRef<((opts?: { nativeAlreadyStopped?: boolean }) => Promise<void>) | null>(null);
  // Only the first finish of a session runs (Stop and a native unexpected end can race).
  const finishStateRef = useRef({ finishing: false });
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
  const [updateState, setUpdateState] = useState<UpdateState | null>(null);
  const checkIdRef = useRef(0);
  const checkForUpdatesRef = useRef<(() => void) | null>(null);
  // In-app About & Support dialog (menu About / Contact Support, Settings → Contact Support).
  const [aboutDialog, setAboutDialog] = useState<{ highlightSupport: boolean } | null>(null);
  const [supportEmailCopied, setSupportEmailCopied] = useState(false);
  const openAboutDialog = (highlightSupport: boolean) => {
    setSupportEmailCopied(false);
    setAboutDialog({ highlightSupport });
  };
  const openSettingsAtRef = useRef<((tab: 'models' | 'hotkeys') => void) | null>(null);
  const solveWithAIRef = useRef<((mode?: 'auto' | 'text' | 'screenshot') => Promise<void>) | null>(null);
  const solveSelectionWithAIRef = useRef<((capturedText: string, reason?: string | null) => Promise<void>) | null>(null);
  const contentScrollRef = useRef<HTMLDivElement | null>(null);
  const selectedTemplateRef = useRef(selectedTemplate); // Current prompt for hotkey listeners (avoids stale closures)
  selectedTemplateRef.current = selectedTemplate;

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

      const u3 = await listen<string>('live_transcript_error', async (event) => {
        const wasListening = isLiveTranscribingRef.current || isRecordingAudioRef.current;
        setIsLiveTranscribing(false);
        // The native session already ended (e.g. audio capture stopped): finish it here too —
        // timers, audio usage and any transcript not sent yet — instead of showing "listening".
        if (wasListening) await stopLiveTranscriptionRef.current?.({ nativeAlreadyStopped: true });
        setMessage(`❌ Transcription error: ${event.payload}`);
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

    const isPro = isProStatus(subscriptionRef.current);
    if (!isPro) {
      setMessage(AUDIO_PRO_MESSAGE);
      audioToggleInFlightRef.current = false;
      return;
    }

    // Start live transcription
    if (!isRecordingAudioRef.current && !isLiveTranscribingRef.current) {
      // Any prompt can be used for Live Audio (the interview language comes from Variables).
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

  const getAccessToken = getStoredAccessToken;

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
          void subs.refreshUsageCounts();
        }
      },
    };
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

  useEffect(() => {
    if (modelConfig && authUser && !usageStats) {
      subs.loadStatsIfMissing(authUser.id, modelConfig);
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
    const isPro = isProStatus(subscriptionRef.current);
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
    finishStateRef.current.finishing = false;

    try {
      setLiveTranscriptFinal('');
      liveTranscriptFinalRef.current = '';
      setLiveTranscriptInterim('');
      setSilenceCountdown(null);
      lastTranscriptTimeRef.current = 0;

      await invoke('start_live_transcription', {
        deepgramKey: dgResult.key,
        model: dgResult.model,
        // Read at start so a change in Variables applies to the next session; the prompt sentence uses the same pick.
        language: interviewLanguageCode(getInterviewLanguagePick()),
        maxSessionSecs: maxSessionSecsArg(effectiveMax),
      });

      setIsLiveTranscribing(true);
      setLanguageTip(interviewLanguageTip(getInterviewLanguagePick(), promptMentionsInterviewLanguage(selectedTemplateRef.current)));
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
  // `nativeAlreadyStopped`: the native session ended on its own (reported via live_transcript_error).
  const stopLiveTranscription = async (opts: { nativeAlreadyStopped?: boolean } = {}) => {
    if (!claimFinish(finishStateRef.current)) return;
    setLanguageTip(null);
    if (silenceTimerRef.current) {
      window.clearInterval(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    setSilenceCountdown(null);

    // Capture session duration before clearing timer
    const sessionDuration = audioSecondsRef.current;

    try {
      if (!opts.nativeAlreadyStopped) {
        try {
          await invoke<string>('stop_live_transcription');
        } catch (e) {
          // The session already ended on its own (racing the native error event): finish normally.
          if (!String(e).includes('No active transcription session')) throw e;
        }
      }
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

  stopLiveTranscriptionRef.current = stopLiveTranscription;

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

  /** Messages for a Live Audio send: first turn from the selected prompt; follow-ups reuse the history. */
  const buildLiveAudioMessages = (transcript: string): Array<{role: string; content: string}> => {
    // Build messages array with conversation history (use ref to avoid stale closure)
    const currentHistory = conversationHistoryRef.current;
    let messages: Array<{role: string; content: string}> = [];

    if (currentHistory.length === 0) {
      // First turn — the selected prompt's system + user prompts (any prompt can be used for Live Audio)
      const { systemPrompt, userMessage } = getConversationPrompts(
        selectedTemplateRef.current,
        transcript,
      );
      messages.push({ role: 'system', content: systemPrompt });
      messages.push({ role: 'user', content: userMessage });
    } else {
      // Follow-up turns — reuse history (earlier Q&A kept), but with the CURRENT prompt's system message,
      // so changing the prompt mid-conversation applies to the next answer without "New Session".
      const { systemPrompt: currentSystemPrompt } = getConversationPrompts(selectedTemplateRef.current, '');
      messages = [...withCurrentSystemPrompt(currentHistory, currentSystemPrompt)];
      messages.push({ role: 'user', content: transcript });
    }

    // Trim if approaching token limit
    return trimConversationHistory(messages);
  };

  /** Streamed Live Audio send (setting "Stream Live Audio answers" on). One answer at a time. */
  const sendTranscriptStreaming = async (transcript: string) => {
    const requestId = newRequestId();
    currentStreamIdRef.current = requestId;
    const isCurrent = () => currentStreamIdRef.current === requestId;

    setIsLoading(true);
    setAiResponse('');
    setStreamingAnswer('');
    setStreamingQuestion(transcript);
    setStreamingFailed(false);
    setIsStreamingAnswer(true);
    setSolveFlowType('audio');
    setSolvePhase('asking');
    setMessage('🤖 Sending to AI…');

    let partial = '';
    // Deltas can arrive faster than the screen refreshes: show the growing text at most once per frame.
    const flushPartial = () => {
      // Clear first: a frame for a non-current request must not leave the ref set (it would block new frames).
      streamingFrameRef.current = null;
      if (!isCurrent()) return;
      setStreamingAnswer(partial);
    };
    try {
      const accessToken = getAccessToken();
      if (!accessToken) {
        setMessage('❌ Session error. Please sign in again.');
        setSolvePhase('error');
        return;
      }
      // Refs, not state: this can run from the once-registered audio hotkey listener (stale closure).
      const model = aiConfigRef.current.selected_model || modelConfigRef.current?.default_pro_model || '';
      const messages = buildLiveAudioMessages(transcript);

      const { text: finalText } = await requestLiveAnswer({
        streaming: true,
        requestId,
        messagesJson: JSON.stringify(messages),
        model,
        accessToken,
        onDelta: (piece) => {
          if (!isCurrent()) return;
          partial += piece;
          if (streamingFrameRef.current === null) {
            streamingFrameRef.current = requestAnimationFrame(flushPartial);
          }
        },
      });
      // New Session / sign-out while it was arriving: the late result is ignored, nothing saved.
      if (!isCurrent()) return;

      const newHistory = historyAfterAnswer(messages, finalText);
      if (newHistory) {
        setConversationHistory(newHistory);
        conversationHistoryRef.current = newHistory;
        setDisplayTranscripts(prev => [...prev, transcript]);
      }
      // The final text replaces the growing one.
      setAiResponse(finalText);
      setStreamingAnswer('');
      setStreamingQuestion('');
      setSolvePhase('idle');
      setMessage('');
    } catch (e) {
      if (!isCurrent()) return;
      // Error mid-stream: show it; the partial text stays visible; nothing goes into the history.
      // Single view shows aiResponse; the conversation view shows the question + partial as a "failed" top entry.
      setAiResponse(partial);
      setStreamingAnswer(partial);
      setStreamingFailed(true);
      setSolvePhase('error');
      const err = String(e);
      setMessage(err.startsWith('❌') ? err : `❌ Error: ${err}`);
    } finally {
      if (isCurrent()) cancelStreamingFrame();
      // Streaming responses carry no usage block.
      void subs.refreshUsageCounts();
      if (isCurrent()) {
        currentStreamIdRef.current = null;
        setIsStreamingAnswer(false);
        setIsLoading(false);
        const queued = queuedTranscriptRef.current;
        queuedTranscriptRef.current = null;
        if (queued) await sendTranscriptToAIRef.current?.(queued);
      }
    }
  };

  const cancelStreamingFrame = () => {
    if (streamingFrameRef.current !== null) {
      cancelAnimationFrame(streamingFrameRef.current);
      streamingFrameRef.current = null;
    }
  };

  /** A page/screenshot solve drops a failed Live Audio entry, so it can't reappear after switching back to audio. */
  const clearFailedLiveAnswer = () => {
    if (currentStreamIdRef.current) return; // an answer is arriving: leave it alone
    setStreamingFailed(false);
    setStreamingQuestion('');
    setStreamingAnswer('');
  };

  /** New Session / sign-out while an answer is arriving: cancel it, drop the partial, save nothing. */
  const abandonLiveStream = () => {
    const activeId = currentStreamIdRef.current;
    cancelStreamingFrame();
    queuedTranscriptRef.current = null;
    setStreamingFailed(false);
    setStreamingAnswer('');
    setStreamingQuestion('');
    setIsStreamingAnswer(false);
    if (!activeId) return;
    currentStreamIdRef.current = null;
    void cancelConversationStream(activeId);
    setIsLoading(false);
    setSolvePhase('idle');
  };

  const handleStreamLiveAnswersChange = (on: boolean) => {
    setStreamingEnabled(on);
    setStreamLiveAnswers(on);
  };

  const sendTranscriptToAI = async (transcript: string) => {
    // No overlap: while an answer streams, a new send waits (queue of one) and goes out when it finishes.
    if (currentStreamIdRef.current) {
      queuedTranscriptRef.current = appendToQueue(queuedTranscriptRef.current, transcript);
      setMessage('⏳ Waiting for the current answer — your next question will be sent right after.');
      return;
    }
    if (streamingEnabled()) {
      await sendTranscriptStreaming(transcript);
      return;
    }

    setStreamingFailed(false);
    setStreamingQuestion('');
    setStreamingAnswer('');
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
      // Refs, not state: this can run from the once-registered audio hotkey listener (stale closure).
      const model = aiConfigRef.current.selected_model || modelConfigRef.current?.default_pro_model || '';

      const messages = buildLiveAudioMessages(transcript);

      const messagesJson = JSON.stringify(messages);

      // Setting off: the old non-streaming command (throws its error; usage comes with the response).
      const proxyResponse = await requestLiveAnswer({
        streaming: false,
        requestId: newRequestId(),
        messagesJson,
        model,
        accessToken,
        onDelta: () => {},
      });

      // Update conversation history + display transcripts
      const newHistory = [...messages, { role: 'assistant', content: proxyResponse.text }];
      setConversationHistory(newHistory);
      conversationHistoryRef.current = newHistory;
      setDisplayTranscripts(prev => [...prev, transcript]);

      setAiResponse(proxyResponse.text);
      setSolvePhase('idle');
      setMessage('');

      if (proxyResponse.usage) {
        await subs.applyProxyUsage(proxyResponse.usage);
      }
    } catch (e) {
      setSolvePhase('error');
      setMessage(`❌ Error: ${String(e)}`);
    } finally {
      setIsLoading(false);
    }
  };
  sendTranscriptToAIRef.current = sendTranscriptToAI;

  const clearConversationHistory = () => {
    abandonLiveStream();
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
          // Pro check happens inside; the selected prompt is used as is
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

  // macOS app menu events. Handlers go through refs so they always call the latest functions.
  useEffect(() => {
    const unsubs: Array<() => void> = [];
    let cancelled = false;
    (async () => {
      try {
        const uCheck = await listen('menu-check-updates', () => { checkForUpdatesRef.current?.(); });
        if (cancelled) { uCheck(); return; }
        unsubs.push(uCheck);
        const uSettings = await listen<string>('menu-open-settings', (event) => {
          if (event.payload === 'models' || event.payload === 'hotkeys') openSettingsAtRef.current?.(event.payload);
        });
        if (cancelled) { uSettings(); return; }
        unsubs.push(uSettings);
        // State setters are stable, so these handlers need no refs.
        const uAbout = await listen('menu-about', () => { setSupportEmailCopied(false); setAboutDialog({ highlightSupport: false }); });
        if (cancelled) { uAbout(); return; }
        unsubs.push(uAbout);
        const uSupport = await listen('menu-contact-support', () => { setSupportEmailCopied(false); setAboutDialog({ highlightSupport: true }); });
        if (cancelled) { uSupport(); return; }
        unsubs.push(uSupport);
      } catch {
        // Not running inside Tauri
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
    if (showSettings) { setSettingsTab(tab); return; }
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
      }
    }, 100);
  };


  const closeUpdateDialog = () => {
    checkIdRef.current++;
    setUpdateState(null);
  };

  const checkForUpdates = async () => {
    if (!authUser?.email) {
      setUpdateState({ status: 'error', message: SIGN_IN_TO_CHECK });
      return;
    }
    const checkId = ++checkIdRef.current;
    const apply = (state: UpdateState) => {
      if (isCurrentCheck(checkId, checkIdRef.current)) setUpdateState(state);
    };
    setUpdateState({ status: 'checking' });
    try {
      const response = await fetch(`${EDGE_FUNCTION_URL}/notification`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${getStoredAccessToken() || ''}`,
          'apikey': SUPABASE_API_KEY,
        },
        body: JSON.stringify({
          email: authUser.email,
          user_type: isProStatus(subscription) ? 'pro' : 'free',
          app_version: packageJson.version,
          platform: runtimePlatform,
        }),
      });
      if (!response.ok) {
        apply({ status: 'error', message: CHECK_FAILED });
        return;
      }
      apply(updateStateFromResponse(packageJson.version, await response.json()));
    } catch {
      apply({ status: 'error', message: CHECK_FAILED });
    }
  };

  // ========== SUPABASE AUTH HANDLERS ==========
  const fetchAnnouncement = async (email: string | undefined, sub: UserSubscription | null) => {
    if (!email) return;
    
    try {
      const userType = isProStatus(sub) ? 'pro' : 'free';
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
          platform: runtimePlatform,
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

    // Since we bypass Supabase JS client, onAuthStateChange doesn't fire; read the stored session.
    await auth.signInFromStoredSession();
  };

  /** Both sign-in paths (Sign In form and the auth listener) end here once the user is set. */
  const handleSignedIn = async ({ user, accessToken, source }: SignedInInfo) => {
    // Fetch subscription and usage data; the Sign In path starts the model config fetch first.
    const sub = source === 'signin'
      ? await subs.loadForUser(user.id, fetchModelConfig(accessToken))
      : await subs.loadForUser(user.id);

    // Fetch announcement
    await fetchAnnouncement(user.email, sub);
  };

  /** Listener "no session" and Sign Out both end here. */
  const handleSignedOut = () => {
    abandonLiveStream();
    setBuilderPromptName(null);
    subs.clear();
  };

  const handleSignOut = async () => {
    try {
      // Sign Out also removes the "Keep me signed in" token (useAuth.signOut); the email stays remembered.
      await auth.signOut();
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

  // Returns { allowed, reason, useBYOKey } - useBYOKey indicates free user should use their own Gemini key
  const canUseAIProxy = (freeCallLimit: number) =>
    checkProxyQuota({ subscription, usageStats, geminiApiKey: aiConfig.gemini_api_key, freeCallLimit });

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
      setCdpReady(status.includes('🟢'));
      setChromeConnectionMode(mode as 'user' | 'app' | 'none');
    } catch (error) {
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

    // Check if user is authenticated
    if (!authUser) {
      setMessage('❌ Please sign in first');
      return;
    }

    // Determine user tier
    const isPro = isProStatus(subscription);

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

    clearFailedLiveAnswer();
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
            await subs.applyProxyUsage(proxyResponse.usage);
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
            await subs.applyProxyUsage(proxyResponse.usage);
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
            await subs.applyProxyUsage(proxyResponse.usage);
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

    const isPro = isProStatus(subscription);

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
    clearFailedLiveAnswer();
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
        await subs.applyProxyUsage(proxyResponse.usage);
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
    checkForUpdatesRef.current = checkForUpdates;
    openSettingsAtRef.current = openSettingsAt;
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
    return <AuthScreen onAuthSuccess={handleAuthSuccess} notice={auth.restoreMessage} />;
  }

  // ========== MAIN APP (LOGGED IN) ==========
  // Pro users include 'active' and 'cancelling' (still have access until period end)
  const handleManageSubscription = async () => {
    if (!subscription?.stripe_customer_id) return;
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
  };

  const isPaidUser = subs.isPro;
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

  const handleSelectSource = (source: InputSource) => {
    const wasAudio = selectedTab && isAudio(selectedTab);
    const nowAudio = isAudio(source);
    
    setSelectedTab(source);
    const rawTitle = isAudio(source) ? source.name : isDisplay(source) ? source.name : (source.title?.trim() || (source as any).url || 'Unknown');
    const titleDiv = document.createElement('div');
    titleDiv.innerHTML = rawTitle;
    const title = titleDiv.textContent || titleDiv.innerText || rawTitle;
    // Free users: tell them up front instead of waiting for them to press Record
    setMessage(nowAudio && !isPaidUser ? AUDIO_PRO_MESSAGE : `Selected: ${title}`);

    // Pro users get audio capture warmed up so the start is instant; any prompt can be used.
    if (nowAudio && !wasAudio) {
      if (isPaidUser) {
        invoke('warm_audio_capture').catch(() => {});
      }
    } else if (wasAudio && !nowAudio) {
      invoke('cooldown_audio_capture').catch(() => {});
    }
  };

  return (
    <div className="app-container">
      <AppHeader
        selectedTab={selectedTab}
        useScreenshot={useScreenshot}
        onUseScreenshotChange={setUseScreenshot}
        isLoading={isLoading}
        withHotkey={withHotkey}
        hotkeys={hotkeys}
        isMacPlatform={isMacPlatform}
        isPaidUser={isPaidUser}
        subscription={subscription}
        usageStats={usageStats}
        proRequestLimitLabel={proRequestLimitLabel}
        usingByoKey={usingByoKey}
        freeCallsUsed={freeCallsUsed}
        freeCallLimitLabel={freeCallLimitLabel}
        onOpenSettings={handleOpenSettings}
        setup={setup}
        onShowSetup={handleShowSetup}
        cdpReady={cdpReady}
        chromeConnectionMode={chromeConnectionMode}
        isOpeningChrome={isOpeningChrome}
        onOpenChrome={openChromeCdp}
      />
      {showStealthPreview && (
        <StealthPreview
          isPro={isPro}
          enabled={isPro && stealthMode}
          onClose={() => setShowStealthPreview(false)}
          onUpgrade={() => {
            setShowStealthPreview(false);
            void openSettingsAt('account');
          }}
        />
      )}

      <SourceBar
        allSources={allSources}
        selectedTab={selectedTab}
        onSelectSource={handleSelectSource}
        onOpenSources={refreshChromeTabsQuietly}
        cdpReady={cdpReady}
        isPaidUser={isPaidUser}
        onOpenChrome={openChromeCdp}
        onRefresh={fetchTabs}
        isRefreshing={isRefreshing}
        onSolve={() => solveWithAI('auto')}
        isLoading={isLoading}
        audioLockedForFree={audioLockedForFree}
        solveHotkey={solveHotkey}
        solveHotkeyRaw={solveHotkeyRaw}
        solveActionLabel={solveActionLabel}
        useScreenshot={useScreenshot}
        hotkeys={hotkeys}
        isRecordingAudio={isRecordingAudio}
        isMacPlatform={isMacPlatform}
      />

      <ListeningStrip
        isRecordingAudio={isRecordingAudio}
        isLiveTranscribing={isLiveTranscribing}
        audioSeconds={audioSeconds}
        liveTranscriptInterim={liveTranscriptInterim}
        liveTranscriptFinal={liveTranscriptFinal}
        silenceCountdown={silenceCountdown}
        conversationHistory={conversationHistory}
        onClearConversation={clearConversationHistory}
        languageTip={languageTip}
      />

      <div className="content" ref={contentScrollRef}>
        <div className="main-section">
          
          {setup.showCard && (
            <SetupChecklist
              variant="card"
              {...setupChecklistProps}
              onHide={setup.hide}
            />
          )}

          <AnnouncementCard
            announcement={announcement}
            showAnnouncement={showAnnouncement}
            onDismiss={() => { announcementDismissedRef.current = true; setShowAnnouncement(false); }}
          />

          {/* Progress stepper during solve flow (2 steps only — disappears when AI responds) */}
          <SolveProgress
            solvePhase={solvePhase}
            isLoading={isLoading}
            isRecordingAudio={isRecordingAudio}
            solveFlowType={solveFlowType}
            modelConfig={modelConfig}
            isPaidUser={isPaidUser}
            usingByoKey={usingByoKey}
            selectedModel={aiConfig.selected_model}
            selectedTemplate={selectedTemplate}
          />

          {/* Non-stepper messages (errors, status messages outside solve flow) */}
          <StatusMessage
            message={message}
            isRecordingAudio={isRecordingAudio}
            solvePhase={solvePhase}
            messageActions={messageActions}
            onMessageAction={runMessageAction}
          />

          <ResponseArea
            conversationHistory={conversationHistory}
            selectedTab={selectedTab}
            displayTranscripts={displayTranscripts}
            codeLanguage={codeLanguage}
            aiResponse={aiResponse}
            streamingQuestion={streamingQuestion}
            streamingAnswer={streamingAnswer}
            isStreamingAnswer={isStreamingAnswer}
            streamingFailed={streamingFailed}
          />
        </div>
      </div>


      {showSettings && (
        <SettingsModal
          tab={settingsTab}
          onTabChange={(tab) => {
            setSettingsTab(tab);
            if (tab === 'prompts') setPromptEditMode('list');
          }}
          onClose={handleCloseSettings}
        >
          {settingsTab === 'account' && (
            <AccountSettingsTab
              email={authUser?.email}
              isPaidUser={isPaidUser}
              usageStats={usageStats}
              freeCallsUsed={freeCallsUsed}
              freeCallLimit={freeCallLimit}
              freeCallLimitLabel={freeCallLimitLabel}
              proRequestLimitLabel={proRequestLimitLabel}
              proAudioHoursLabel={proAudioHoursLabel}
              proModelNames={proModelNames}
              hasStripeCustomer={!!subscription?.stripe_customer_id}
              isSubscribing={isSubscribing}
              onSubscribe={handleSubscribe}
              onManageSubscription={handleManageSubscription}
              onSignOut={handleSignOut}
            />
          )}

          {settingsTab === 'models' && (
            <ModelsSettingsTab
              isPaidUser={isPaidUser}
              modelConfig={modelConfig}
              selectedModel={aiConfig.selected_model}
              onSelectedModelChange={(modelId) => setAiConfig({...aiConfig, selected_model: modelId})}
              savedKey={aiConfig.gemini_api_key}
              usingByoKey={usingByoKey}
              freeCallsUsed={freeCallsUsed}
              freeCallLimit={freeCallLimit}
              freeCallLimitLabel={freeCallLimitLabel}
              freeCallsExhausted={freeCallsExhausted}
              freeSitesRestricted={freeSitesRestricted}
              proRequestLimitLabel={proRequestLimitLabel}
              byoKeyDraft={byoKeyDraft}
              byoKeyError={byoKeyError}
              byoKeyVerifying={byoKeyVerifying}
              onByoKeyDraftChange={(value) => { setByoKeyDraft(value); setByoKeyError(''); }}
              onSaveByoKey={handleSaveByoKey}
              onRemoveByoKey={handleRemoveByoKey}
              onOpenKeyPage={() => invoke('open_url', { url: 'https://aistudio.google.com/app/apikey' })}
              isSubscribing={isSubscribing}
              onSubscribe={handleSubscribe}
            />
          )}

          {settingsTab === 'prompts' && (
            <PromptsSettingsTab
              mode={promptEditMode}
              listKey={`prompt-list-${promptSyncVersion}`}
              editingPromptId={editingPromptId}
              listProps={{
                selectedTemplate,
                onSelectTemplate: (id: string) => {
                  setSelectedTemplate(id);
                  localStorage.setItem('prompt_template', id);
                },
                onEditPrompt: (id: string) => {
                  setEditingPromptId(id);
                  setPromptEditMode('edit');
                },
                onOpenDocuments: async () => { await refreshDocumentPlaceholders(); setShowDocumentManager(true); },
                onOpenVariables: async () => { await refreshDocumentPlaceholders(); setShowVariablesManager(true); },
                documents: documentPlaceholders,
                variablesVersion,
                onCreateWithAI: (name: string) => setBuilderPromptName(name),
                aiCostNotice: builderCostNotice({
                  isPro,
                  hasByoKey: !isPro && !!aiConfig.gemini_api_key,
                  lifetimeUsed: subscription?.lifetime_ai_calls || 0,
                  freeLimit: modelConfig?.free_call_limit ?? 0,
                }),
                aiBlockedMessage: builderBlockedMessage(),
              }}
              aiNotes={notesForPrompt(aiNotesState, editingPromptId)}
              placeholderContext={placeholderContext}
              onFixPlaceholder={async () => { await refreshDocumentPlaceholders(); setShowDocumentManager(true); }}
              onCancelEdit={() => {
                setPromptEditMode('list');
                setEditingPromptId(null);
                setAiNotesState(null);
              }}
            />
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
              onPreviewStealth={() => setShowStealthPreview(true)}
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
              streamLiveAnswers={streamLiveAnswers}
              onStreamLiveAnswersChange={handleStreamLiveAnswersChange}
              setupChecklist={setupChecklistProps}
              about={{
                version: packageJson.version,
                onCheckUpdates: () => { void checkForUpdates(); },
                onOpenGuide: () => { invoke('open_url', { url: GUIDE_URL }).catch(console.error); },
                onContactSupport: () => openAboutDialog(true),
              }}
            />
          )}
        </SettingsModal>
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


      {updateState && (
        <UpdateDialog
          state={updateState}
          onDownload={(url) => { invoke('open_external_url', { url }).catch(console.error); closeUpdateDialog(); }}
          onClose={closeUpdateDialog}
        />
      )}

      {aboutDialog && (
        <AboutDialog
          version={packageJson.version}
          highlightSupport={aboutDialog.highlightSupport}
          copied={supportEmailCopied}
          onCopyEmail={() => {
            navigator.clipboard.writeText(SUPPORT_EMAIL)
              .then(() => setSupportEmailCopied(true))
              .catch((e) => console.error('Failed to copy support email:', e));
          }}
          onOpenGuide={() => { invoke('open_url', { url: GUIDE_URL }).catch(console.error); }}
          onOpenWebsite={() => { invoke('open_url', { url: WEBSITE_URL }).catch(console.error); }}
          onClose={() => setAboutDialog(null)}
        />
      )}
    </div>
  );
}

export default App;
