// Real-time audio transcription via Deepgram's streaming WebSocket API.
//
// Captures system audio (same as audio.rs), but instead of recording to a file,
// streams PCM chunks to Deepgram and emits live transcript events to the frontend.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use futures_util::{SinkExt, StreamExt};
use lazy_static::lazy_static;
use serde::{Deserialize, Serialize};
use tauri::Emitter;
use tokio_tungstenite::tungstenite::Message;

lazy_static! {
    static ref TRANSCRIPTION_ACTIVE: AtomicBool = AtomicBool::new(false);
    static ref SESSIONS: SessionRegistry = SessionRegistry::default();
    static ref FINAL_TRANSCRIPT: Mutex<String> = Mutex::new(String::new());
}

/// One stop flag per live session plus a generation counter. A session that ends late (after
/// the user pressed Stop and started a new one) keeps its own stopped flag and is no longer
/// "current", so it can't report an error for, or clear the state of, the new session.
#[derive(Default)]
pub struct SessionRegistry {
    inner: Mutex<(u64, Option<Arc<AtomicBool>>)>,
}

impl SessionRegistry {
    /// Start a new session: returns its generation and its own stop flag.
    pub fn begin(&self) -> (u64, Arc<AtomicBool>) {
        let mut g = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        g.0 += 1;
        let flag = Arc::new(AtomicBool::new(false));
        g.1 = Some(flag.clone());
        (g.0, flag)
    }

    /// Signal the current session to stop.
    pub fn stop_current(&self) {
        let g = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(flag) = &g.1 {
            flag.store(true, Ordering::Relaxed);
        }
    }

    #[cfg(test)]
    pub fn is_current(&self, generation: u64) -> bool {
        self.inner.lock().unwrap_or_else(|e| e.into_inner()).0 == generation
    }

    /// Clear `active` only if `generation` is still the current session. Check and clear happen
    /// under the registry lock, so an older session can't clear the flag of a session that is
    /// starting at the same moment (start calls `begin()` before setting the flag).
    pub fn finish_if_current(&self, generation: u64, active: &AtomicBool) -> bool {
        let g = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if g.0 != generation {
            return false;
        }
        active.store(false, Ordering::Relaxed);
        true
    }
}

#[derive(Debug, Serialize, Clone)]
pub struct TranscriptEvent {
    pub text: String,
    pub is_final: bool,
    words: Vec<SpeechWord>,
}

#[derive(Debug, Deserialize)]
struct DeepgramResponse {
    #[serde(rename = "type")]
    msg_type: Option<String>,
    channel: Option<DeepgramChannel>,
    #[allow(dead_code)]
    speech_final: Option<bool>,
    is_final: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct DeepgramChannel {
    alternatives: Vec<DeepgramAlternative>,
}

#[derive(Debug, Deserialize)]
struct DeepgramAlternative {
    transcript: String,
    #[serde(default)]
    words: Vec<SpeechWord>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
struct SpeechWord {
    start: f64,
    end: f64,
    word: String,
    punctuated_word: Option<String>,
}

/// Extra seconds the audio recorder may run past the session limit (the app stops at the limit).
pub const RECORDER_TIMEOUT_MARGIN_SECS: u64 = 60;
/// Recorder limit when the app did not say how long the session may last: never shorter than
/// the server's 90-minute live-session cap.
pub const DEFAULT_RECORDER_TIMEOUT_SECS: u64 = 5400 + RECORDER_TIMEOUT_MARGIN_SECS;

/// The macOS audio recorder exits after `--timeout` seconds. It used to be a fixed 300 s, which
/// silently ended live listening after 5 minutes.
pub fn recorder_timeout_secs(max_session_secs: Option<u64>) -> u64 {
    match max_session_secs {
        Some(secs) if secs > 0 => secs + RECORDER_TIMEOUT_MARGIN_SECS,
        _ => DEFAULT_RECORDER_TIMEOUT_SECS,
    }
}

/// A session that ends without the user pressing Stop (audio capture ended, Deepgram closed)
/// is reported to the app so it does not keep showing "listening".
pub fn unexpected_end_error(stopped_by_user: bool) -> Option<String> {
    if stopped_by_user {
        None
    } else {
        Some("Live listening stopped unexpectedly. Press Reconnect to try again.".to_string())
    }
}

pub async fn start_live_transcription(
    app_handle: tauri::AppHandle,
    deepgram_key: String,
    model: String,
    language: String,
    max_session_secs: Option<u64>,
) -> Result<(), String> {
    if model.trim().is_empty() {
        return Err("No transcription model configured by the server".to_string());
    }
    if TRANSCRIPTION_ACTIVE.load(Ordering::Relaxed) {
        return Err("Live transcription is already active".to_string());
    }

    // begin() before setting the flag: see `finish_if_current`.
    let (generation, stop_signal) = SESSIONS.begin();
    TRANSCRIPTION_ACTIVE.store(true, Ordering::Relaxed);

    if let Ok(mut t) = FINAL_TRANSCRIPT.lock() {
        t.clear();
    }

    tokio::spawn(async move {
        let result = run_transcription_session(app_handle.clone(), deepgram_key, model, language, max_session_secs, stop_signal.clone()).await;
        let stopped = stop_signal.swap(true, Ordering::Relaxed);
        // A late-ending older session must not report errors for, or reset, the current one.
        if SESSIONS.finish_if_current(generation, &TRANSCRIPTION_ACTIVE) && !stopped {
            if let Err(e) = result {
                println!("[Transcription] Session error: {}", e);
                let _ = app_handle.emit("live_transcript_error", e.clone());
            }
        } else if let Err(e) = result {
            println!("[Transcription] Earlier session ended after a newer one started: {}", e);
        }
        println!("[Transcription] Session ended");
    });

    Ok(())
}

pub fn stop_live_transcription() -> Result<String, String> {
    if !TRANSCRIPTION_ACTIVE.load(Ordering::Relaxed) {
        return Err("No active transcription session".to_string());
    }

    SESSIONS.stop_current();

    // Give the async task a moment to finalize
    std::thread::sleep(std::time::Duration::from_millis(300));

    let transcript = FINAL_TRANSCRIPT
        .lock()
        .map(|t| t.clone())
        .unwrap_or_default();

    TRANSCRIPTION_ACTIVE.store(false, Ordering::Relaxed);

    Ok(transcript)
}

async fn run_transcription_session(
    app_handle: tauri::AppHandle,
    deepgram_key: String,
    model: String,
    language: String,
    max_session_secs: Option<u64>,
    stop_signal: Arc<AtomicBool>,
) -> Result<(), String> {
    use tokio_tungstenite::connect_async;

    let lang_param = if language.is_empty() || language == "auto" {
        "multi".to_string()
    } else {
        language
    };

    let url = format!(
        "wss://api.deepgram.com/v1/listen?\
         model={}&language={}&punctuate=true&smart_format=true\
         &interim_results=true&utterance_end_ms=3000&vad_events=true\
         &encoding=linear16&sample_rate=16000&channels=1",
        model, lang_param
    );

    println!("[Transcription] Connecting to Deepgram: {}", url);

    let request = tokio_tungstenite::tungstenite::http::Request::builder()
        .uri(&url)
        .header("Authorization", format!("Bearer {}", deepgram_key))
        .header("Host", "api.deepgram.com")
        .header("Connection", "Upgrade")
        .header("Upgrade", "websocket")
        .header("Sec-WebSocket-Version", "13")
        .header(
            "Sec-WebSocket-Key",
            tokio_tungstenite::tungstenite::handshake::client::generate_key(),
        )
        .body(())
        .map_err(|e| format!("Failed to build WebSocket request: {}", e))?;

    let (ws_stream, _) = tokio::time::timeout(std::time::Duration::from_secs(12), connect_async(request))
        .await
        .map_err(|_| "Deepgram connection timed out".to_string())?
        .map_err(|e| format!("Failed to connect to Deepgram: {}", e))?;
    if stop_signal.load(Ordering::Relaxed) {
        return Ok(());
    }
    let _ = app_handle.emit("live_transcript_connected", ());

    println!("[Transcription] Connected to Deepgram");
    let _ = app_handle.emit("live_transcript_status", "connected");

    let (mut ws_sender, mut ws_receiver) = ws_stream.split();

    // Spawn audio capture thread that sends PCM chunks
    let stop_audio = stop_signal.clone();
    let (audio_tx, mut audio_rx) = tokio::sync::mpsc::channel::<Vec<u8>>(64);

    std::thread::spawn(move || {
        if let Err(e) = capture_audio_to_channel(audio_tx, stop_audio, recorder_timeout_secs(max_session_secs)) {
            println!("[Transcription] Audio capture error: {}", e);
        }
    });

    // Forward audio chunks to Deepgram WebSocket + periodic KeepAlive
    let stop_send = stop_signal.clone();
    let send_handle = tokio::spawn(async move {
        let mut keepalive_interval = tokio::time::interval(tokio::time::Duration::from_secs(8));
        keepalive_interval.tick().await; // consume the immediate first tick

        loop {
            if stop_send.load(Ordering::Relaxed) {
                break;
            }
            tokio::select! {
                chunk = audio_rx.recv() => {
                    match chunk {
                        Some(data) => {
                            if ws_sender.send(Message::Binary(data)).await.is_err() {
                                break;
                            }
                        }
                        None => break,
                    }
                }
                _ = keepalive_interval.tick() => {
                    if ws_sender.send(Message::Text(r#"{"type":"KeepAlive"}"#.to_string())).await.is_err() {
                        break;
                    }
                }
            }
        }
        let _ = ws_sender.send(Message::Text(r#"{"type":"CloseStream"}"#.to_string())).await;
    });

    // Receive transcript events from Deepgram
    let stop_recv = stop_signal.clone();
    let app_recv = app_handle.clone();

    let started = std::time::Instant::now();
    let mut last_speech = started;
    let mut watchdog = tokio::time::interval(std::time::Duration::from_millis(250));
    loop {
        let msg = tokio::select! {
            _ = watchdog.tick() => {
                if stop_recv.load(Ordering::Relaxed) || send_handle.is_finished() { break; }
                // Enforce the same limits even when the webview's timers are throttled.
                let idle = last_speech.elapsed().as_secs() >= 360;
                if idle || max_session_secs.is_some_and(|limit| limit > 0 && started.elapsed().as_secs() >= limit) {
                    send_handle.abort();
                    let _ = app_recv.emit("live_transcript_limit", idle);
                    return Ok(());
                }
                continue;
            }
            incoming = ws_receiver.next() => match incoming { Some(msg) => msg, None => break },
        };
        if stop_recv.load(Ordering::Relaxed) {
            break;
        }

        match msg {
            Ok(Message::Text(text)) => {
                if let Ok(resp) = serde_json::from_str::<DeepgramResponse>(&text) {
                    if let Some(channel) = resp.channel {
                        if let Some(alt) = channel.alternatives.first() {
                            let transcript_text = alt.transcript.trim().to_string();
                            if transcript_text.is_empty() {
                                continue;
                            }

                            let is_final = resp.is_final.unwrap_or(false);
                            last_speech = std::time::Instant::now();

                            if is_final {
                                if let Ok(mut t) = FINAL_TRANSCRIPT.lock() {
                                    if !t.is_empty() {
                                        t.push(' ');
                                    }
                                    t.push_str(&transcript_text);
                                }
                            }

                            let event = TranscriptEvent {
                                text: transcript_text,
                                is_final,
                                words: alt.words.clone(),
                            };
                            let _ = app_recv.emit("live_transcript", &event);
                        }
                    }

                    // Handle UtteranceEnd event (silence detected by Deepgram)
                    if resp.msg_type.as_deref() == Some("UtteranceEnd") {
                        let _ = app_recv.emit("live_transcript_utterance_end", ());
                    }
                }
            }
            Ok(Message::Close(_)) => {
                println!("[Transcription] Deepgram closed connection");
                break;
            }
            Err(e) => {
                println!("[Transcription] WebSocket error: {}", e);
                break;
            }
            _ => {}
        }
    }

    send_handle.abort();
    println!("[Transcription] Session cleanup complete");

    if let Some(e) = unexpected_end_error(stop_signal.load(Ordering::Relaxed)) {
        return Err(e);
    }
    Ok(())
}

// Platform-specific audio capture that sends PCM16 mono 16kHz chunks over the channel

#[cfg(target_os = "macos")]
fn capture_audio_to_channel(
    tx: tokio::sync::mpsc::Sender<Vec<u8>>,
    stop_signal: Arc<AtomicBool>,
    recorder_timeout_secs: u64,
) -> Result<(), String> {
    use std::io::{BufRead, BufReader, Read};
    use std::process::{Command, Stdio};

    // Cool down the warm helper first — its SCStream can conflict with ours
    crate::audio::cooldown_audio_capture();

    let bin_path = crate::audio::macos::find_helper_binary()?;

    let mut wav_path = std::env::temp_dir();
    wav_path.push("cracking_interview_stream.wav");

    // Spawn audio helper in streaming mode
    let mut child = Command::new(&bin_path)
        .arg("--stream-pcm")
        .arg("--out")
        .arg(&wav_path)
        .arg("--timeout")
        .arg(recorder_timeout_secs.to_string())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to start audio helper: {}", e))?;

    // Read stderr for status messages
    if let Some(stderr) = child.stderr.take() {
        std::thread::spawn(move || {
            let reader = BufReader::new(stderr);
            for line in reader.lines().flatten() {
                println!("[Transcription] audio-helper: {}", line);
            }
        });
    }

    // Read raw PCM from stdout
    if let Some(mut stdout) = child.stdout.take() {
        let mut buf = vec![0u8; 3200]; // 100ms of 16kHz mono 16-bit = 3200 bytes
        loop {
            if stop_signal.load(Ordering::Relaxed) {
                break;
            }

            match stdout.read(&mut buf) {
                Ok(0) => break, // EOF
                Ok(n) => {
                    if tx.blocking_send(buf[..n].to_vec()).is_err() {
                        break;
                    }
                }
                Err(_) => break,
            }
        }
    }

    // Stop the helper and wait for full cleanup
    if let Some(mut stdin) = child.stdin.take() {
        use std::io::Write;
        let _ = writeln!(stdin, "stop");
    }
    let _ = child.wait();

    // Clean up temp file
    let _ = std::fs::remove_file(&wav_path);

    Ok(())
}

#[cfg(target_os = "windows")]
fn capture_audio_to_channel(
    tx: tokio::sync::mpsc::Sender<Vec<u8>>,
    stop_signal: Arc<AtomicBool>,
    _recorder_timeout_secs: u64, // Windows WASAPI capture has no recorder timeout
) -> Result<(), String> {
    use windows::Win32::Media::Audio::*;
    use windows::Win32::System::Com::*;

    const WAVE_FORMAT_IEEE_FLOAT: u16 = 0x0003;
    const WAVE_FORMAT_EXTENSIBLE: u16 = 0xFFFE;

    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED).ok();

        let enumerator: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                .map_err(|e| format!("CoCreateInstance failed: {}", e))?;

        let render_device = enumerator
            .GetDefaultAudioEndpoint(eRender, eConsole)
            .map_err(|e| format!("GetDefaultAudioEndpoint failed: {}", e))?;

        let loopback_client: IAudioClient = render_device
            .Activate(CLSCTX_ALL, None)
            .map_err(|e| format!("Activate loopback failed: {}", e))?;

        let loopback_pwfx = loopback_client
            .GetMixFormat()
            .map_err(|e| format!("GetMixFormat failed: {}", e))?;

        let loopback_wfx: &WAVEFORMATEX = &*loopback_pwfx;
        let src_rate = loopback_wfx.nSamplesPerSec as f64;
        let src_channels = loopback_wfx.nChannels as usize;
        let is_float = loopback_wfx.wFormatTag == WAVE_FORMAT_IEEE_FLOAT
            || loopback_wfx.wFormatTag == WAVE_FORMAT_EXTENSIBLE;

        let hns_buffer: i64 = 1_000_000; // 100ms

        loopback_client
            .Initialize(
                AUDCLNT_SHAREMODE_SHARED,
                AUDCLNT_STREAMFLAGS_LOOPBACK,
                hns_buffer,
                0,
                loopback_wfx,
                None,
            )
            .map_err(|e| format!("Initialize loopback failed: {}", e))?;

        let capture: IAudioCaptureClient = loopback_client
            .GetService()
            .map_err(|e| format!("GetService failed: {}", e))?;

        loopback_client
            .Start()
            .map_err(|e| format!("Start loopback failed: {}", e))?;

        let target_rate = 16000.0f64;
        let volume_boost: f32 = 5.0;
        let mut accumulator: Vec<f32> = Vec::new();

        loop {
            if stop_signal.load(Ordering::Relaxed) {
                break;
            }

            let mut packet_length = capture
                .GetNextPacketSize()
                .map_err(|e| format!("GetNextPacketSize failed: {}", e))?;

            while packet_length != 0 {
                let mut data_ptr: *mut u8 = std::ptr::null_mut();
                let mut num_frames: u32 = 0;
                let mut flags: u32 = 0;

                capture
                    .GetBuffer(&mut data_ptr, &mut num_frames, &mut flags, None, None)
                    .map_err(|e| format!("GetBuffer failed: {}", e))?;

                if flags & (AUDCLNT_BUFFERFLAGS_SILENT.0 as u32) != 0 {
                    for _ in 0..(num_frames as usize) {
                        accumulator.push(0.0);
                    }
                } else if !data_ptr.is_null() {
                    let bytes_per_frame = loopback_wfx.nBlockAlign as usize;
                    let byte_count = num_frames as usize * bytes_per_frame;
                    let slice = std::slice::from_raw_parts(data_ptr, byte_count);

                    if is_float {
                        let floats: &[f32] = std::slice::from_raw_parts(
                            slice.as_ptr() as *const f32,
                            byte_count / std::mem::size_of::<f32>(),
                        );
                        for frame in 0..(num_frames as usize) {
                            let mut sum = 0.0f32;
                            for ch in 0..src_channels {
                                sum += floats[frame * src_channels + ch];
                            }
                            accumulator.push((sum / src_channels as f32) * volume_boost);
                        }
                    } else {
                        let ints: &[i16] = std::slice::from_raw_parts(
                            slice.as_ptr() as *const i16,
                            byte_count / std::mem::size_of::<i16>(),
                        );
                        for frame in 0..(num_frames as usize) {
                            let mut sum = 0.0f32;
                            for ch in 0..src_channels {
                                sum += ints[frame * src_channels + ch] as f32 / i16::MAX as f32;
                            }
                            accumulator.push((sum / src_channels as f32) * volume_boost);
                        }
                    }
                }

                capture.ReleaseBuffer(num_frames).ok();

                packet_length = capture
                    .GetNextPacketSize()
                    .map_err(|e| format!("GetNextPacketSize failed: {}", e))?;
            }

            // Resample accumulated audio to 16kHz and send
            let resampled_len = (accumulator.len() as f64 * target_rate / src_rate) as usize;
            if resampled_len > 0 {
                let mut pcm_bytes: Vec<u8> = Vec::with_capacity(resampled_len * 2);
                for i in 0..resampled_len {
                    let src_idx = (i as f64 * src_rate / target_rate) as usize;
                    let mut sample = if src_idx < accumulator.len() {
                        accumulator[src_idx]
                    } else {
                        0.0
                    };
                    sample = sample.max(-0.95).min(0.95);
                    let pcm = (sample * i16::MAX as f32) as i16;
                    pcm_bytes.extend_from_slice(&pcm.to_le_bytes());
                }

                let consumed = (resampled_len as f64 * src_rate / target_rate) as usize;
                if consumed < accumulator.len() {
                    accumulator.drain(0..consumed);
                } else {
                    accumulator.clear();
                }

                if tx.blocking_send(pcm_bytes).is_err() {
                    break;
                }
            }

            std::thread::sleep(std::time::Duration::from_millis(20));
        }

        loopback_client.Stop().ok();
        CoTaskMemFree(Some(loopback_pwfx as *const _ as *const _));
    }

    Ok(())
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn capture_audio_to_channel(
    _tx: tokio::sync::mpsc::Sender<Vec<u8>>,
    _stop_signal: Arc<AtomicBool>,
    _recorder_timeout_secs: u64,
) -> Result<(), String> {
    Err("Live transcription is only supported on macOS and Windows".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recorder_timeout_follows_the_session_limit_with_margin() {
        assert_eq!(recorder_timeout_secs(Some(5400)), 5400 + RECORDER_TIMEOUT_MARGIN_SECS);
        assert_eq!(recorder_timeout_secs(Some(600)), 600 + RECORDER_TIMEOUT_MARGIN_SECS);
    }

    #[test]
    fn recorder_timeout_falls_back_when_unknown_or_zero() {
        assert_eq!(recorder_timeout_secs(None), DEFAULT_RECORDER_TIMEOUT_SECS);
        assert_eq!(recorder_timeout_secs(Some(0)), DEFAULT_RECORDER_TIMEOUT_SECS);
        assert!(DEFAULT_RECORDER_TIMEOUT_SECS >= 5400, "fallback must not cut a 90-minute session");
    }

    #[test]
    fn each_session_has_its_own_stop_flag() {
        let reg = SessionRegistry::default();
        let (gen1, flag1) = reg.begin();
        reg.stop_current();
        assert!(flag1.load(Ordering::Relaxed), "stopping sets the current session's flag");
        let (gen2, flag2) = reg.begin();
        // Starting a new session must not clear the old session's stop flag.
        assert!(flag1.load(Ordering::Relaxed), "old session stays stopped");
        assert!(!flag2.load(Ordering::Relaxed), "new session starts running");
        assert_ne!(gen1, gen2);
    }

    #[test]
    fn only_the_current_session_counts_as_current() {
        let reg = SessionRegistry::default();
        let (gen1, _) = reg.begin();
        assert!(reg.is_current(gen1));
        let (gen2, _) = reg.begin();
        assert!(!reg.is_current(gen1), "a late-ending old session is not current");
        assert!(reg.is_current(gen2));
    }

    #[test]
    fn finish_clears_active_only_for_the_current_session() {
        let reg = SessionRegistry::default();
        let active = AtomicBool::new(true);
        let (gen1, _) = reg.begin();
        let (gen2, _) = reg.begin();
        assert!(!reg.finish_if_current(gen1, &active), "old session must not clear the flag");
        assert!(active.load(Ordering::Relaxed));
        assert!(reg.finish_if_current(gen2, &active));
        assert!(!active.load(Ordering::Relaxed));
    }

    #[test]
    fn session_end_is_an_error_only_when_the_user_did_not_stop() {
        assert_eq!(unexpected_end_error(true), None);
        let msg = unexpected_end_error(false).expect("unexpected end reports an error");
        assert!(msg.contains("stopped unexpectedly"));
    }
}
