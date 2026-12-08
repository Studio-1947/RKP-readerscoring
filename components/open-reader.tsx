"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { ScoreGuide } from "@/components/reading-context";
import { ReaderDashboard } from "@/components/reader-dashboard";
import { QuizTab } from "@/components/quiz-tab";
import { ReaderProfile } from "@/components/reader-profile";
import { AuthControls } from "@/components/auth-controls";
import { BrandLogo } from "@/components/brand-logo";
import { downloadScoreCard as downloadScoreCardImage } from "@/lib/score-card";
import { BookOpen, FileCode, HelpCircle, Info, Languages, Mic, Moon, Play, RotateCcw, Share2, Sun, Timer, TrendingUp, Trophy, UserRound, Volume2, X } from "lucide-react";
import { ReadingScore, scoreReading } from "@/lib/scoring";
import { loadSavedReaderDetails, saveReaderAttempt } from "@/lib/reader-storage";
import { createClient } from "@/utils/supabase/client";

type Language = "hi" | "en";
type View = "practice" | "quiz" | "leaderboard" | "progress" | "profile";

const navConfig: Record<View, { icon: React.ReactNode; labelHi: string; labelEn: string; shortHi: string; shortEn: string }> = {
  practice: { icon: <BookOpen className="size-4 shrink-0 sm:size-4.5" />, labelHi: "आज का पाठ", labelEn: "Today’s reading", shortHi: "पाठ", shortEn: "Read" },
  quiz: { icon: <HelpCircle className="size-4 shrink-0 sm:size-4.5" />, labelHi: "क्विज़", labelEn: "Quiz", shortHi: "क्विज़", shortEn: "Quiz" },
  leaderboard: { icon: <Trophy className="size-4 shrink-0 sm:size-4.5" />, labelHi: "लीडरबोर्ड", labelEn: "Leaderboard", shortHi: "लीडरबोर्ड", shortEn: "Leaderboard" },
  progress: { icon: <TrendingUp className="size-4 shrink-0 sm:size-4.5" />, labelHi: "मेरी प्रगति", labelEn: "My progress", shortHi: "प्रगति", shortEn: "Progress" },
  profile: { icon: <UserRound className="size-4 shrink-0 sm:size-4.5" />, labelHi: "प्रोफ़ाइल", labelEn: "Profile", shortHi: "प्रोफ़ाइल", shortEn: "Profile" },
};
type Status = "ready" | "recording" | "transcribing" | "details" | "result" | "unsupported";
type Passage = { id: string; sequence: number; title: string; difficulty_editorial: string; lines: string[]; reference_text: string; word_count_whitespace: number };
type Details = { name: string; age: string; phone: string; email: string; place: string; consent: boolean; leaderboardOptIn: boolean };
type Leader = { reader_label: string; best_score: number };
type StreakStats = { current: number; weekly: number; monthly: number };
type Props = { passages: Passage[] };
type TranscriptSource = "browser" | "server";
const MAX_RECORDING_SECONDS = 90;
type SpeechRecognitionResultEventLike = {
  resultIndex: number;
  results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
};
type BrowserSpeechRecognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionResultEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
};

async function normalizeRecordingToWav(recording: Blob) {
  const context = new AudioContext();
  try {
    const decoded = await context.decodeAudioData(await recording.arrayBuffer());
    const targetRate = 16_000;
    const frameCount = Math.max(1, Math.round(decoded.duration * targetRate));
    const pcm = new Int16Array(frameCount);
    const rateRatio = decoded.sampleRate / targetRate;
    const channels = Array.from({ length: decoded.numberOfChannels }, (_, channel) => decoded.getChannelData(channel));

    for (let frame = 0; frame < frameCount; frame += 1) {
      const sourceFrame = Math.min(decoded.length - 1, Math.floor(frame * rateRatio));
      let sample = 0;
      for (const channel of channels) {
        sample += channel[sourceFrame] || 0;
      }
      sample = Math.max(-1, Math.min(1, sample / channels.length));
      pcm[frame] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
    }

    const wav = new ArrayBuffer(44 + pcm.byteLength);
    const view = new DataView(wav);
    const writeText = (offset: number, value: string) => {
      for (let index = 0; index < value.length; index += 1) view.setUint8(offset + index, value.charCodeAt(index));
    };
    writeText(0, "RIFF");
    view.setUint32(4, 36 + pcm.byteLength, true);
    writeText(8, "WAVE");
    writeText(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, targetRate, true);
    view.setUint32(28, targetRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeText(36, "data");
    view.setUint32(40, pcm.byteLength, true);
    new Int16Array(wav, 44).set(pcm);
    return new Blob([wav], { type: "audio/wav" });
  } finally {
    await context.close().catch(() => undefined);
  }
}
type SpeechRecognitionConstructor = new () => BrowserSpeechRecognition;

const copy = {
  hi: {
    title: "राजकमल रीडर", motto: "अपनी आवाज़ में साहित्य", newPassage: "नई रचना", listen: "पहले सुनें", stopListen: "सुनना रोकें",
    start: "रिकॉर्ड करना शुरू करें", finish: "रिकॉर्डिंग पूरी करें", ready: "तैयार होने पर शुरू करें", help: "पंक्तियाँ अपनी आवाज़ में पढ़ें",
    recording: "आपकी आवाज़ रिकॉर्ड हो रही है", recordingHelp: "आराम से और स्पष्ट पढ़ें", transcribing: "आपकी reading जाँची जा रही है…", transcribingHelp: "कुछ क्षण लग सकते हैं",
    profileTag: "स्कोर अनलॉक करें", profileTitle: "अपना विस्तृत स्कोर देखें", profileHelp: "अपनी accuracy, pace और passage coverage देखने के लिए ये विवरण भरें।",
    name: "पूरा नाम *", age: "आयु (ऐच्छिक)", phone: "फ़ोन नंबर (ऐच्छिक)", email: "ईमेल (ऐच्छिक)", place: "शहर / स्थान (ऐच्छिक)",
    consent: "मैं सहमत हूँ कि राजकमल मेरे स्कोर के लिए ये विवरण इस्तेमाल कर सकता है।",
    privacy: "आपकी रिकॉर्डिंग सुरक्षित ट्रांसक्रिप्शन सेवा को भेजी जाती है और काम पूरा होते ही हटाने का अनुरोध किया जाता है। यह ऐप सहमति के बाद आपके विवरण, पहचाना गया पाठ और स्कोर सहेजता है।",
    view: "मेरा स्कोर देखें", saving: "सहेजा जा रहा है…", result: "आपका परिणाम", great: "आपका पाठ पूरा हुआ", score: "कुल स्कोर",
    accuracy: "शुद्धता", fluency: "प्रवाह", completion: "पूर्णता", speed: "गति", retry: "फिर पढ़ें", share: "परिणाम शेयर करें",
    unsupported: "इस browser में audio recording उपलब्ध नहीं है। नया Chrome, Edge, Firefox या Safari इस्तेमाल करें।",
    recordingError: "माइक्रोफ़ोन की अनुमति दें और फिर कोशिश करें।", processingError: "रिकॉर्डिंग को पढ़ा नहीं जा सका। फिर से कोशिश करें।",
    voiceError: "Hindi आवाज़ उपलब्ध नहीं है। अपनी device voice settings जाँचें।", missing: "यह जानकारी भरें।",
    ageError: "5 से 120 के बीच आयु भरें।", phoneError: "मान्य फ़ोन नंबर भरें।", emailError: "मान्य ईमेल भरें।", copied: "परिणाम कॉपी हो गया है।",
    noMicFound: "कोई माइक्रोफ़ोन नहीं मिला। अपनी device settings जाँचें।",
    serviceBlocked: "इस browser ने आवाज़ पहचान सेवा रोक दी है। Chrome या Edge पर कोशिश करें।",
    networkError: "आवाज़ पहचान सेवा तक नहीं पहुँचा जा सका। इंटरनेट जाँचें और फिर कोशिश करें।",
    langUnsupported: "इस browser में हिंदी आवाज़ पहचान उपलब्ध नहीं है। Chrome या Edge पर कोशिश करें।",
    noSpeechHint: "अभी कुछ सुनाई नहीं दिया — माइक के पास थोड़ा तेज़ पढ़ें।",
    stalled: "कोई आवाज़ पहचानी नहीं गई। माइक्रोफ़ोन जाँचें और फिर पढ़ें।",
  },
  en: {
    title: "Rajkamal Reader", motto: "Literature in your voice", newPassage: "New passage", listen: "Listen first", stopListen: "Stop listening",
    start: "Start recording", finish: "Finish recording", ready: "Ready when you are", help: "Read the passage aloud in your own voice",
    recording: "Your voice is being recorded", recordingHelp: "Read slowly and clearly", transcribing: "Checking your reading…", transcribingHelp: "This may take a few moments",
    profileTag: "UNLOCK YOUR SCORE", profileTitle: "See your reading breakdown", profileHelp: "Complete these details to unlock your accuracy, pace and passage-coverage metrics.",
    name: "Full name *", age: "Age (optional)", phone: "Phone number (optional)", email: "Email (optional)", place: "City / place (optional)",
    consent: "I agree that Rajkamal may use these details for my score.",
    privacy: "Your recording is sent to a secure transcription service and deletion is requested after processing. This app saves your details, recognized text and score after consent.",
    view: "View my score", saving: "Saving…", result: "YOUR RESULT", great: "Your reading is complete", score: "TOTAL SCORE",
    accuracy: "Accuracy", fluency: "Fluency", completion: "Completion", speed: "Speed", retry: "Read again", share: "Share result",
    unsupported: "Audio recording is unavailable in this browser. Use a current version of Chrome, Edge, Firefox, or Safari.",
    recordingError: "Allow microphone access and try again.", processingError: "We could not process this recording. Please try again.",
    voiceError: "A Hindi voice is unavailable. Check your device voice settings.", missing: "Complete this field.",
    ageError: "Enter an age from 5 to 120.", phoneError: "Enter a valid phone number.", emailError: "Enter a valid email.", copied: "Your result is copied and ready to share.",
    noMicFound: "No microphone was found. Check your device settings.",
    serviceBlocked: "This browser blocked the speech service. Try Chrome or Edge.",
    networkError: "We could not reach the speech service. Check your internet connection and try again.",
    langUnsupported: "Hindi speech recognition is unavailable in this browser. Try Chrome or Edge.",
    noSpeechHint: "We can't hear you yet — read a little louder, closer to the mic.",
    stalled: "We could not hear any reading. Check your microphone and read again.",
  },
} as const;

const emptyScore: ReadingScore = { total: 0, accuracy: 0, fluency: 0, completion: 0, consistency: 0, wordsRead: 0, expectedWords: 0, wordsPerMinute: 0, xp: 0 };

function calculateStreakStats(timestamps: string[]): StreakStats {
  const dateKey = (date: Date) => date.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const activeDays = new Set(timestamps.map(value => dateKey(new Date(value))));
  const today = new Date();
  const day = new Date(today);
  if (!activeDays.has(dateKey(day))) day.setDate(day.getDate() - 1);
  let current = 0;
  while (activeDays.has(dateKey(day))) {
    current += 1;
    day.setDate(day.getDate() - 1);
  }
  const monday = new Date(today);
  monday.setHours(0, 0, 0, 0);
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
  const dates = [...activeDays].map(value => new Date(`${value}T00:00:00+05:30`));
  return { current, weekly: dates.filter(value => value >= monday && value <= today).length, monthly: dates.filter(value => value >= monthStart && value <= today).length };
}

const micLog = (event: string, details: Record<string, unknown> = {}) => {
  console.info(`[Rajkamal Reader][mic] ${event}`, { at: new Date().toISOString(), ...details });
};

function speechChunks(lines: string[], maxLength = 150) {
  const sentences = lines.flatMap((line) => line.match(/[^।!?]+[।!?]?/gu) ?? [line]);
  const chunks: string[] = [];
  for (const sentence of sentences) {
    const words = sentence.trim().split(/\s+/u).filter(Boolean);
    let chunk = "";
    for (const word of words) {
      const candidate = chunk ? `${chunk} ${word}` : word;
      if (chunk && candidate.length > maxLength) {
        chunks.push(chunk);
        chunk = word;
      } else {
        chunk = candidate;
      }
    }
    if (chunk) chunks.push(chunk);
  }
  return chunks;
}

export default function OpenReader({ passages: initialPassages }: Props) {
  const [passages, setPassages] = useState<Passage[]>(initialPassages);
  const [language, setLanguage] = useState<Language>("hi");
  const [darkMode, setDarkMode] = useState(false);
  const [activeView, setActiveView] = useState<View>("practice");
  const [index, setIndex] = useState(0);
  const [status, setStatus] = useState<Status>("ready");
  const [seconds, setSeconds] = useState(0);
  const [transcript, setTranscript] = useState("");
  const [score, setScore] = useState<ReadingScore>(emptyScore);
  const [error, setError] = useState("");
  const [samplePlaying, setSamplePlaying] = useState(false);
  const [transcriptionStatus, setTranscriptionStatus] = useState("");
  const [transcriptionSeconds, setTranscriptionSeconds] = useState(0);
  const [transcriptSource, setTranscriptSource] = useState<TranscriptSource>("browser");
  const [transcriptionProof, setTranscriptionProof] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [browserHint, setBrowserHint] = useState("");
  const [recordingUrl, setRecordingUrl] = useState("");
  const recordingUrlRef = useRef("");
  const recognitionRestart = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recordingTimeout = useRef<number | null>(null);
  const recognitionFinish = useRef<Promise<void>>(Promise.resolve());
  const resolveRecognitionFinish = useRef<(() => void) | null>(null);
  const recognitionRetries = useRef(0);
  const [details, setDetails] = useState<Details>({ name: "", age: "", phone: "", email: "", place: "", consent: false, leaderboardOptIn: true });
  const [errors, setErrors] = useState<Partial<Record<keyof Details, string>>>({});
  const [topLeaders, setTopLeaders] = useState<Leader[]>([]);
  const [savedReader, setSavedReader] = useState<Details | null>(null);
  const [streakStats, setStreakStats] = useState<StreakStats>({ current: 0, weekly: 0, monthly: 0 });
  const [completedPassageIds, setCompletedPassageIds] = useState<Set<string>>(new Set());
  const [modalScoreVisible, setModalScoreVisible] = useState(false);
  const passageIndexInitialized = useRef(false);
  const mediaRecorder = useRef<MediaRecorder | null>(null);
  const microphoneStream = useRef<MediaStream | null>(null);
  const microphoneStarting = useRef(false);
  const audioChunks = useRef<Blob[]>([]);
  const browserRecognition = useRef<BrowserSpeechRecognition | null>(null);
  const browserFinalTranscript = useRef("");
  const browserLatestTranscript = useRef("");
  const stoppedAt = useRef(0);
  const listeningToken = useRef(0);
  const listening = useRef(false);
  const startedAt = useRef(0);
  const attempts = useRef(0);
  const savedReaderRef = useRef<Details | null>(null);
  const [profileRefreshKey, setProfileRefreshKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void fetch("/api/content/passages").then((response) => response.ok ? response.json() : null).then((payload: { passages?: Passage[] } | null) => {
        if (!cancelled && payload?.passages?.length) { setPassages(payload.passages); setIndex(0); }
      }).catch(() => undefined);
    }, 0);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, []);

  const passage = passages[index];
  const t = copy[language];
  const recording = status === "recording";
  const busy = recording || status === "transcribing";
  const elapsed = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;

  async function refreshSavedReader() {
    const saved = await loadSavedReaderDetails().catch(() => null);
    if (!saved) {
      savedReaderRef.current = null;
      setSavedReader(null);
      setDetails({ name: "", age: "", phone: "", email: "", place: "", consent: false, leaderboardOptIn: true });
      setProfileRefreshKey((k) => k + 1);
      return;
    }
    const restored: Details = { ...saved, consent: true, leaderboardOptIn: saved.leaderboardOptIn === true };
    savedReaderRef.current = restored;
    setSavedReader(restored);
    setDetails(restored);
    setProfileRefreshKey((k) => k + 1);
  }

  useEffect(() => {
    const stored = window.localStorage.getItem("rkp-theme");
    const dark = stored === "dark" || (!stored && window.matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.classList.toggle("dark", dark);
    const frame = window.requestAnimationFrame(() => setDarkMode(dark));
    return () => window.cancelAnimationFrame(frame);
  }, []);

  function toggleTheme() {
    const next = !darkMode; setDarkMode(next); window.localStorage.setItem("rkp-theme", next ? "dark" : "light"); document.documentElement.classList.toggle("dark", next);
  }

  useEffect(() => {
    if (!recording) return;
    const timer = window.setInterval(() => setSeconds(Math.floor((Date.now() - startedAt.current) / 1000)), 500);
    return () => window.clearInterval(timer);
  }, [recording]);

  useEffect(() => {
    if (status !== "transcribing") return;
    const started = Date.now();
    const timer = window.setInterval(() => setTranscriptionSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [status]);

  useEffect(() => {
    if (status !== "details") return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeDetailsModal();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [status]);

  useEffect(() => {
    let cancelled = false;
    async function restoreReader() {
      try {
        await refreshSavedReader();
        if (cancelled) return;
      } catch {
        // A missing/expired anonymous session simply behaves like a new reader.
      }
    }
    void restoreReader();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function loadLeaders() {
      try {
        const supabase = createClient();
        const [{ data }, { data: auth }] = await Promise.all([
          supabase.rpc("practice_leaderboard"),
          supabase.auth.getUser(),
        ]);
        if (!cancelled) setTopLeaders((data ?? []).slice(0, 3));
        if (auth.user) {
          const { data: history } = await supabase.from("reading_attempts").select("created_at,passage_id").order("created_at", { ascending: false }).limit(370);
          if (!cancelled && history) {
            setStreakStats(calculateStreakStats(history.map(row => row.created_at)));
            const doneIds = new Set(history.map(row => row.passage_id));
            setCompletedPassageIds(doneIds);
            if (!passageIndexInitialized.current) {
              passageIndexInitialized.current = true;
              const firstUnseen = passages.findIndex((item) => !doneIds.has(item.id));
              if (firstUnseen !== -1) setIndex(firstUnseen);
            }
          }
        }
      } catch {
        if (!cancelled) setTopLeaders([]);
      }
    }
    void loadLeaders();
    return () => { cancelled = true; };
  }, [status, passages]);

  useEffect(() => () => {
    micLog("component cleanup");
    stoppedAt.current = Date.now();
    if (recognitionRestart.current) clearTimeout(recognitionRestart.current);
    if (recordingTimeout.current) clearTimeout(recordingTimeout.current);
    if (recordingUrlRef.current) URL.revokeObjectURL(recordingUrlRef.current);
    resolveRecognitionFinish.current?.();
    const recorder = mediaRecorder.current;
    mediaRecorder.current = null;
    if (recorder && recorder.state !== "inactive") {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      recorder.onerror = null;
      recorder.stop();
    }
    microphoneStream.current?.getTracks().forEach((track) => track.stop());
    microphoneStream.current = null;
    browserRecognition.current?.abort();
    browserRecognition.current = null;
    listeningToken.current += 1;
    listening.current = false;
    window.speechSynthesis?.cancel();
  }, []);

  function releaseMicrophone(reason = "unspecified") {
    micLog("releasing media stream", {
      reason,
      tracks: microphoneStream.current?.getTracks().map((track) => ({
        kind: track.kind,
        enabled: track.enabled,
        muted: track.muted,
        readyState: track.readyState,
      })) ?? [],
    });
    microphoneStream.current?.getTracks().forEach((track) => track.stop());
    microphoneStream.current = null;
    microphoneStarting.current = false;
  }

  function resetAttempt() {
    setStatus("ready"); setSeconds(0); setTranscript(""); setScore(emptyScore); setError(""); setErrors({}); setTranscriptionStatus(""); setTranscriptSource("browser");
    setModalScoreVisible(false);
    browserFinalTranscript.current = "";
    browserLatestTranscript.current = "";
  }

  function closeDetailsModal() {
    // Closing (by mistake or on purpose) keeps the transcript/score around so the
    // reader can resume and save it later instead of losing a completed reading.
    setStatus("ready");
  }

  function nextPassage() {
    if (busy) return;
    setIndex((value) => {
      for (let step = 1; step <= passages.length; step += 1) {
        const candidate = (value + step) % passages.length;
        if (!completedPassageIds.has(passages[candidate].id)) return candidate;
      }
      return (value + 1) % passages.length;
    });
    resetAttempt();
  }

  function startBrowserRecognition() {
    const speechWindow = window as typeof window & {
      SpeechRecognition?: SpeechRecognitionConstructor;
      webkitSpeechRecognition?: SpeechRecognitionConstructor;
    };
    const Recognition = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
    if (!Recognition) {
      setBrowserHint(language === "hi" ? "लाइव पाठ उपलब्ध नहीं है। रिकॉर्डिंग से पाठ बनाया जाएगा।" : "Live text is unavailable. Your recording will still be transcribed.");
      return;
    }

    const recognition = new Recognition();
    browserRecognition.current = recognition;
    const prefix = browserFinalTranscript.current;
    let retryable = true;
    recognitionFinish.current = new Promise<void>((resolve) => { resolveRecognitionFinish.current = resolve; });
    const finish = resolveRecognitionFinish.current;
    recognition.lang = "hi-IN";
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.onstart = () => {
      micLog("browser recognition listening");
      setBrowserHint(language === "hi" ? "लाइव पाठ सुन रहा है…" : "Listening for live text…");
    };
    recognition.onresult = (event) => {
      if (browserRecognition.current !== recognition) return;
      recognitionRetries.current = 0;
      let interim = "";
      let final = prefix;
      for (let item = 0; item < event.results.length; item += 1) {
        const result = event.results[item];
        const text = result[0]?.transcript?.trim() ?? "";
        if (result.isFinal && text) final = `${final} ${text}`.trim();
        else if (text) interim = `${interim} ${text}`.trim();
      }
      browserFinalTranscript.current = final;
      browserLatestTranscript.current = `${final} ${interim}`.trim();
      setTranscript(browserLatestTranscript.current);
    };
    recognition.onerror = (event) => {
      micLog("browser speech recognition error", { error: event.error });
      retryable = event.error === "no-speech" || event.error === "network";
      setBrowserHint(event.error === "no-speech" ? t.noSpeechHint : event.error === "network" ? t.networkError : t.serviceBlocked);
    };
    recognition.onend = () => {
      micLog("browser recognition ended", { retryable, retries: recognitionRetries.current });
      finish?.();
      if (browserRecognition.current !== recognition) return;
      browserRecognition.current = null;
      if (!stoppedAt.current && mediaRecorder.current?.state === "recording" && retryable && recognitionRetries.current < 3) {
        recognitionRetries.current += 1;
        recognitionRestart.current = setTimeout(() => {
          if (!stoppedAt.current && mediaRecorder.current?.state === "recording") startBrowserRecognition();
        }, 300);
      }
    };
    try { recognition.start(); }
    catch (caught) {
      finish?.(); browserRecognition.current = null;
      setBrowserHint(t.serviceBlocked);
      micLog("browser speech recognition unavailable", { error: String(caught) });
    }
  }

  async function transcribeWithSpeechmatics(blob: Blob) {
    const supabase = createClient();
    let { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData.session) {
      const created = await supabase.auth.signInAnonymously();
      if (created.error || !created.data.session) throw new Error("Unable to start a secure reader session.");
      sessionData = { session: created.data.session };
    }
    const body = new FormData();
    const extension = blob.type.includes("wav") ? "wav" : blob.type.includes("mp4") ? "mp4" : blob.type.includes("ogg") ? "ogg" : "webm";
    body.append("audio", blob, `reading.${extension}`);
    body.append("passageId", passage.id);
    const response = await fetch("/api/transcribe", { method: "POST", body, headers: { Authorization: `Bearer ${sessionData.session.access_token}` }, signal: AbortSignal.timeout(55_000) });
    const payload = await response.json().catch(() => ({ error: "Transcription returned an invalid response." })) as { text?: string; proof?: string; error?: string; code?: string; detail?: string; requestId?: string };
    if (!response.ok || !payload.text || !payload.proof) throw new Error(`${payload.error || "Transcription failed."} [${payload.code || response.status}${payload.detail ? ` : ${payload.detail}` : ""}${payload.requestId ? ` / ${payload.requestId}` : ""}]`);
    return { text: payload.text.trim(), proof: payload.proof };
  }

  async function startRecording() {
    if (mediaRecorder.current || microphoneStarting.current) return;
    microphoneStarting.current = true;
    setError("");
    micLog("start requested", {
      mediaRecorderSupported: typeof MediaRecorder !== "undefined",
      mediaDevicesSupported: Boolean(navigator.mediaDevices?.getUserMedia),
      visibilityState: document.visibilityState,
      secureContext: window.isSecureContext,
    });
    if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      microphoneStarting.current = false;
      setStatus("unsupported");
      return;
    }

    try {
      micLog("requesting browser microphone permission");
      microphoneStream.current = await navigator.mediaDevices.getUserMedia({ audio: true });
      const audioTracks = microphoneStream.current.getAudioTracks();
      micLog("media stream acquired", {
        active: microphoneStream.current.active,
        tracks: audioTracks.map((track) => ({ enabled: track.enabled, muted: track.muted, readyState: track.readyState })),
      });
      audioTracks.forEach((track) => {
        track.addEventListener("mute", () => micLog("media track muted", { readyState: track.readyState }));
        track.addEventListener("unmute", () => micLog("media track unmuted", { readyState: track.readyState }));
        track.addEventListener("ended", () => micLog("media track ended by browser/device", { readyState: track.readyState }));
      });
    } catch (caught) {
      const permissionError = caught instanceof DOMException ? { name: caught.name, message: caught.message } : { value: String(caught) };
      console.error("[Rajkamal Reader][mic] getUserMedia failed", permissionError);
      microphoneStarting.current = false;
      setStatus("ready");
      setError(t.recordingError);
      return;
    }

    window.speechSynthesis?.cancel();
    setSamplePlaying(false);
    audioChunks.current = [];
    stoppedAt.current = 0;
    startedAt.current = Date.now();
    attempts.current += 1;
    setTranscript("");
    setBrowserHint("");
    recognitionRetries.current = 0;
    recognitionFinish.current = Promise.resolve();
    if (recordingUrlRef.current) URL.revokeObjectURL(recordingUrlRef.current);
    recordingUrlRef.current = "";
    setRecordingUrl("");
    browserFinalTranscript.current = "";
    browserLatestTranscript.current = "";
    setSeconds(0);
    const mimeType = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"]
      .find((candidate) => MediaRecorder.isTypeSupported(candidate));
    try {
      const recorder = new MediaRecorder(microphoneStream.current, {
        ...(mimeType ? { mimeType } : {}),
        audioBitsPerSecond: 32_000,
      });
      mediaRecorder.current = recorder;
      recorder.ondataavailable = (event) => {
        if (event.data.size) audioChunks.current.push(event.data);
      };
      recorder.onerror = (event) => {
        console.error("[Rajkamal Reader][mic] MediaRecorder error", event);
        setError(t.processingError);
      };
      recorder.onstop = async () => {
        mediaRecorder.current = null;
        await Promise.race([recognitionFinish.current, new Promise<void>((resolve) => setTimeout(resolve, 1500))]);
        if (browserRecognition.current) {
          browserRecognition.current.onresult = null;
          browserRecognition.current.abort();
          browserRecognition.current = null;
        }
        releaseMicrophone("recording completed");
        const duration = Math.max(1, Math.floor((stoppedAt.current - startedAt.current) / 1000));
        setSeconds(duration);
        try {
          const recordedBlob = new Blob(audioChunks.current, { type: recorder.mimeType || "audio/webm" });
          let blob = recordedBlob;
          try {
            blob = await normalizeRecordingToWav(recordedBlob);
            micLog("recording normalized for Speechmatics", { originalBytes: recordedBlob.size, wavBytes: blob.size });
          } catch (caught) {
            micLog("recording normalization unavailable; using original container", { error: String(caught) });
          }
          recordingUrlRef.current = URL.createObjectURL(blob);
          setRecordingUrl(recordingUrlRef.current);
          micLog("recording ready for Speechmatics transcription", { bytes: blob.size, mimeType: blob.type, duration });
          setTranscriptionStatus(language === "hi" ? "रिकॉर्डिंग का सुरक्षित ट्रांसक्रिप्शन हो रहा है…" : "Securely transcribing your recording…");
          const { text, proof } = await transcribeWithSpeechmatics(blob);
          if (!text) throw new Error("No speech was recognized");
          setTranscript(text);
          setTranscriptionProof(proof);
          setTranscriptSource("server");
          const nextScore = scoreReading(passage.reference_text, text, duration, attempts.current);
          setScore(nextScore);
          setError("");
          const returningReader = savedReaderRef.current;
          if (returningReader) {
            setIsSaving(true);
            await saveReaderAttempt({ details: { ...returningReader, leaderboardOptIn: returningReader.leaderboardOptIn && true }, passage, transcript: text, durationSeconds: duration, score: nextScore, scoringSource: "server", proof });
            setStatus("result");
            setIsSaving(false);
          } else {
            setStatus("details");
          }
        } catch (caught) {
          console.error("[Rajkamal Reader][mic] Speechmatics transcription failed", caught);
          const fallback = browserLatestTranscript.current.trim();
          if (fallback) {
            setTranscript(fallback);
            setTranscriptionProof("");
            setTranscriptSource("browser");
            const nextScore = scoreReading(passage.reference_text, fallback, duration, attempts.current);
            setScore(nextScore);
            setError(language === "hi" ? "सर्वर उपलब्ध नहीं था—यह browser का अनुमानित अभ्यास स्कोर है और सेव नहीं किया जा सकता।" : "The server was unavailable—this is an unverified browser practice score and cannot be saved.");
            // Unverified transcripts have no signed proof, and saveReaderAttempt requires one,
            // so there is nothing to persist here regardless of whether the reader is known.
            // Go straight to the result view instead of the save modal, which would only fail.
            setStatus("result");
          } else {
            setError(caught instanceof Error ? caught.message : t.processingError);
            setStatus("ready");
          }
        }
      };
      recorder.start(1000);
      recordingTimeout.current = window.setTimeout(finishRecording, MAX_RECORDING_SECONDS * 1000);
      startBrowserRecognition();
      micLog("MediaRecorder started", { mimeType: recorder.mimeType });
      microphoneStarting.current = false;
      setStatus("recording");
    } catch (caught) {
      console.error("[Rajkamal Reader][mic] MediaRecorder start failed", caught);
      mediaRecorder.current = null;
      releaseMicrophone("MediaRecorder start failed");
      setStatus("ready");
      setError(t.recordingError);
    }
  }

  function finishRecording() {
    const recorder = mediaRecorder.current;
    if (!recorder || recorder.state === "inactive" || stoppedAt.current) return;
    stoppedAt.current = Date.now();
    if (recordingTimeout.current) {
      clearTimeout(recordingTimeout.current);
      recordingTimeout.current = null;
    }
    micLog("finish requested by reader");
    setTranscriptionSeconds(0);
    setStatus("transcribing");
    if (recognitionRestart.current) clearTimeout(recognitionRestart.current);
    try { browserRecognition.current?.stop(); }
    catch (caught) { micLog("browser recognition stop failed", { error: String(caught) }); }
    // Explicitly flush the current MediaRecorder segment before stopping. Some
    // mobile browsers otherwise produce a non-empty WebM/MP4 blob whose final
    // container metadata/audio cluster is incomplete and rejected by the ASR.
    try { recorder.requestData(); }
    catch (caught) { micLog("final audio flush failed", { error: String(caught) }); }
    window.setTimeout(() => {
      if (recorder.state !== "inactive") recorder.stop();
    }, 150);
  }

  function listen() {
    const synth = window.speechSynthesis;
    if (!synth || typeof SpeechSynthesisUtterance === "undefined") { setError(t.voiceError); return; }
    if (listening.current || samplePlaying) {
      listeningToken.current += 1;
      listening.current = false;
      synth.cancel();
      setSamplePlaying(false);
      return;
    }
    const token = listeningToken.current + 1;
    listeningToken.current = token;
    listening.current = true;
    setSamplePlaying(true);
    setError("");
    synth.cancel();
    if (synth.paused) synth.resume();
    const chunks = speechChunks(passage.lines);
    let chunkIndex = 0;
    const stop = () => {
      if (listeningToken.current !== token) return;
      listening.current = false;
      setSamplePlaying(false);
    };
    const speakNext = () => {
      if (listeningToken.current !== token) return;
      const text = chunks[chunkIndex];
      if (!text) { stop(); return; }
      chunkIndex += 1;
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = "hi-IN";
      utterance.rate = 0.82;
      utterance.pitch = 1;
      const voices = synth.getVoices();
      utterance.voice = voices.find((voice) => voice.lang.toLowerCase() === "hi-in")
        ?? voices.find((voice) => voice.lang.toLowerCase().startsWith("hi"))
        ?? null;
      utterance.onend = () => window.setTimeout(speakNext, 35);
      utterance.onerror = (event) => {
        if (listeningToken.current !== token || event.error === "canceled" || event.error === "interrupted") return;
        stop();
        setError(t.voiceError);
      };
      synth.speak(utterance);
    };
    speakNext();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next: Partial<Record<keyof Details, string>> = {};
    if (!details.name.trim()) next.name = t.missing;
    if (details.age) {
      const age = Number(details.age);
      if (!Number.isInteger(age) || age < 5 || age > 120) next.age = t.ageError;
    }
    if (details.phone && details.phone.replace(/\D/g, "").length < 10) next.phone = t.phoneError;
    if (details.email && !/^\S+@\S+\.\S+$/.test(details.email)) next.email = t.emailError;
    setErrors(next);
    if (Object.keys(next).length) return;
    setIsSaving(true); setError("");
    try {
      await saveReaderAttempt({ details: { ...details, leaderboardOptIn: transcriptSource === "server" && details.leaderboardOptIn }, passage, transcript, durationSeconds: seconds, score, scoringSource: transcriptSource, proof: transcriptionProof });
      const persisted = { ...details, leaderboardOptIn: transcriptSource === "server" && details.leaderboardOptIn };
      savedReaderRef.current = persisted;
      setSavedReader(persisted);
      setModalScoreVisible(true);
    } catch {
      setError(language === "hi" ? "आपके विवरण save नहीं हो पाए। Supabase setup और internet connection जाँचें।" : "We could not save your result. Check the Supabase setup and internet connection.");
    } finally { setIsSaving(false); }
  }

  async function share() {
    const message = language === "hi" ? `मैंने “${passage.title}” पढ़ा और ${score.total}/100 स्कोर किया।` : `I read “${passage.title}” and scored ${score.total}/100.`;
    if (navigator.share) await navigator.share({ title: "Rajkamal Reader", text: message });
    else { await navigator.clipboard.writeText(message); setError(t.copied); }
  }

  function downloadScoreCard() {
    downloadScoreCardImage({
      readerName: savedReader?.name || details.name || (language === "hi" ? "पाठक" : "Reader"),
      kicker: language === "hi" ? "हिंदी साहित्यिक पाठ" : "HINDI LITERARY PASSAGE",
      title: passage.title,
      totalScore: score.total,
      metrics: [
        { label: language === "hi" ? "शुद्धता" : "ACCURACY", value: `${score.accuracy}%` },
        { label: language === "hi" ? "प्रवाह" : "FLUENCY", value: `${score.fluency}%` },
        { label: language === "hi" ? "गति" : "SPEED", value: `${score.wordsPerMinute} WPM` },
      ],
      hindi: language === "hi",
      filename: "rajkamal-reading-score.png",
    });
  }

  const field = "mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-3 py-3 outline-none focus:border-[#b42332] focus:ring-2 focus:ring-[#b42332]/15";
  const statusTitle = recording ? t.recording : status === "transcribing" ? t.transcribing : t.ready;
  const statusHelp = recording ? t.recordingHelp : status === "transcribing" ? (transcriptionStatus || t.transcribingHelp) : t.help;

  return <main className="padhaku-shell min-h-screen pb-24">
    <header className="reader-topbar"><div className="reader-topbar-inner">
      <div className="flex shrink-0 items-center">
        <BrandLogo className="h-7 w-auto sm:h-8 lg:h-9.5" />
      </div>
      <nav className="desktop-reader-nav" aria-label={language === "hi" ? "मुख्य नेविगेशन" : "Main navigation"}>
        {(["practice", "quiz", "leaderboard", "progress", "profile"] as View[]).map((view) => {
          const item = navConfig[view];
          return (
            <button key={view} disabled={busy} aria-current={activeView === view ? "page" : undefined} className={activeView === view ? "active" : ""} onClick={() => setActiveView(view)}>
              {item.icon}
              <span>{language === "hi" ? item.labelHi : item.labelEn}</span>
            </button>
          );
        })}
      </nav>
      <div className="flex shrink-0 items-center gap-2"><button type="button" disabled={busy} onClick={toggleTheme} className="reader-icon-button" aria-label={darkMode ? "Use light theme" : "Use dark theme"}>{darkMode ? <Sun className="size-4" /> : <Moon className="size-4" />}</button><button disabled={busy} onClick={() => setLanguage(language === "hi" ? "en" : "hi")} className="flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs font-bold text-[#7e1421] sm:gap-2 sm:px-4 sm:text-sm lg:px-5 lg:text-base disabled:cursor-wait disabled:opacity-50"><Languages className="size-3.5 sm:size-4 lg:size-4.5" />{language === "hi" ? "English" : "हिंदी"}</button><AuthControls hindi={language === "hi"} onAuthenticated={refreshSavedReader} onProfile={() => setActiveView("profile")} /></div>
    </div></header>
    {activeView === "practice" ? <section className="padhaku-practice">
      <div className="padhaku-intro"><div><p className="padhaku-eyebrow">{language === "hi" ? "हिंदी रीडिंग स्कोर" : "HINDI READING SCORE"}</p><h1>{language === "hi" ? "पढ़िए, रिकॉर्ड कीजिए, स्कोर बढ़ाइए।" : "Read, record, improve your score."}</h1><p>{language === "hi" ? "आज का छोटा हिंदी पाठ अपनी आवाज़ में पढ़ें।" : "Read today’s short Hindi passage in your own voice."}</p></div><button onClick={nextPassage} disabled={busy} className="padhaku-new"><RotateCcw className="size-4" />{t.newPassage}</button></div>
      <div className="padhaku-grid">
        <article className="padhaku-card">
          <div className="padhaku-title-row"><div><h2>{passage.title}</h2></div><button onClick={listen} disabled={busy} aria-pressed={samplePlaying} className={samplePlaying ? "speaking" : ""}><span><Volume2 className="size-4" /></span>{samplePlaying ? t.stopListen : t.listen}</button></div>
          <div className="padhaku-passage">{passage.lines.map((line) => <p key={line}>{line}</p>)}</div>
          <div className="padhaku-meta"><span>{passage.word_count_whitespace} {language === "hi" ? "शब्द" : "words"}</span><span>{language === "hi" ? "लगभग 1 मिनट" : "about 1 minute"}</span><span>हिंदी</span></div>
          <section className={`padhaku-record ${busy ? "active" : ""}`} aria-live="polite" aria-busy={status === "transcribing"}>
            <div className="padhaku-record-copy"><strong>{statusTitle}</strong><span>{statusHelp}</span></div>
            <div className="padhaku-record-actions"><span><Timer className="size-4" />{elapsed}</span>{recording ? <button onClick={finishRecording} className="recording"><Mic className="size-4" />{t.finish}</button> : <button onClick={startRecording} disabled={status === "transcribing"}><Play className="size-4 fill-current" />{t.start}</button>}</div>
            {recording && <div className="padhaku-wave">{Array.from({ length: 18 }).map((_, item) => <i key={item} className="audio-bar" style={{ height: `${20 + ((item * 23) % 65)}%` }} />)}</div>}
            {recording && <p className="padhaku-error" translate="no">{transcript || browserHint}</p>}
            {status === "transcribing" && <div className="transcription-loader col-span-full" role="status" aria-live="polite">
              <span className="transcription-spinner" aria-hidden="true" />
              <div><strong>{language === "hi" ? "आपकी आवाज़ जाँची जा रही है" : "Analyzing your recording"}</strong><p>{language === "hi" ? "कृपया यह पेज खुला रखें। इसमें कुछ सेकंड लग सकते हैं।" : "Please keep this page open. This may take a few seconds."}</p></div>
              <time>{transcriptionSeconds}s</time>
              <i aria-hidden="true"><b /></i>
            </div>}
            {recordingUrl && !recording && status !== "transcribing" && <div className="col-span-full"><p>{language === "hi" ? "अपनी रिकॉर्डिंग सुनें" : "Listen to your recording"}</p><audio controls src={recordingUrl} className="w-full" /></div>}
            {error && <p className="padhaku-error" role="alert"><Info className="size-4" />{error}</p>}
          </section>
        </article>
        <aside className="padhaku-side">
          <section className="padhaku-leader"><div className="padhaku-side-title"><div><p>{language === "hi" ? "इस हफ्ते" : "THIS WEEK"}</p><h2>{language === "hi" ? "लीडरबोर्ड" : "Leaderboard"}</h2></div><Info className="size-5" aria-hidden="true" /></div><div className="padhaku-ranks">{topLeaders.length ? topLeaders.map((row, i) => <p key={`${i}-${row.reader_label}`}><span>{i + 1}</span><strong>{row.reader_label}</strong><b>{row.best_score}</b></p>) : <div className="padhaku-ranks-empty">{language === "hi" ? "अभी कोई सत्यापित स्कोर नहीं है।" : "No verified scores yet."}</div>}</div><button disabled={busy} onClick={() => setActiveView("leaderboard")}>{language === "hi" ? "पूरी सूची देखें →" : "View full leaderboard →"}</button></section>
          <section className="padhaku-streak"><p>{language === "hi" ? "पढ़ाकू क्लब स्ट्रीक" : "PADHAKU CLUB STREAK"}</p><div><h2>{streakStats.current ? `${streakStats.current} ${language === "hi" ? "दिन की स्ट्रीक" : "day streak"}` : (language === "hi" ? "आज से स्ट्रीक शुरू करें" : "Start your streak today")}</h2><span aria-hidden="true">🔥</span></div><div className="streak-periods"><article><b>{streakStats.weekly}/7</b><span>{language === "hi" ? "इस हफ्ते" : "This week"}</span></article><article><b>{streakStats.monthly}</b><span>{language === "hi" ? "इस महीने" : "This month"}</span></article></div><i><b style={{ width: `${(streakStats.weekly / 7) * 100}%` }} /></i><p>{savedReader ? (language === "hi" ? "आपकी अगली रीडिंग अपने-आप स्कोर और सेव होगी।" : "Your next reading will be scored and saved automatically.") : (language === "hi" ? "पहला स्कोर सेव करने के बाद आपकी पहचान अपने-आप हो जाएगी।" : "After saving your first score, you’ll be recognized automatically.")}</p><button disabled={busy} onClick={() => setActiveView("progress")}>{language === "hi" ? "अपनी प्रगति देखें →" : "View your progress →"}</button></section>
        </aside>
      </div>
      <ScoreGuide hindi={language === "hi"} />
      {status === "unsupported" && <div className="mt-5 rounded-2xl border border-amber-300 bg-amber-50 p-5 text-sm text-amber-950">{t.unsupported}</div>}
      {status === "details" && <div className="reader-modal fixed inset-0 z-[70] flex items-end justify-center bg-stone-950/45 p-0 sm:items-center sm:p-6" role="presentation">
        <section role="dialog" aria-modal="true" aria-label={modalScoreVisible ? t.result : t.profileTitle} className="reader-modal-card mt-5 flex max-h-[92dvh] w-full flex-col overflow-hidden border border-[#e5b043]/70 bg-[#fffaf0]">
          <div className="flex shrink-0 items-center justify-end gap-3 px-5 pt-4 sm:px-7 sm:pt-5">
            <button type="button" onClick={modalScoreVisible ? resetAttempt : closeDetailsModal} aria-label={language === "hi" ? "बंद करें" : "Close"} className="-mr-2 grid size-10 shrink-0 place-items-center rounded-full text-stone-500 hover:bg-stone-900/5 hover:text-stone-800"><X className="size-5" /></button>
          </div>
          {modalScoreVisible ? <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-6 pt-1 sm:px-7">
            <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-start">
              <div><p className="flex items-center gap-2 text-xs font-bold tracking-[.16em] text-[#b42332]">{t.result}</p><h2 className="serif mt-2 text-2xl font-bold sm:text-3xl">{t.great}</h2></div>
              <div className="rounded-2xl bg-[#b42332] px-6 py-4 text-center text-white"><p className="text-xs font-bold uppercase tracking-widest text-white/70">{t.score}</p><p className="serif text-4xl font-bold">{score.total}<span className="text-lg text-white/70">/100</span></p></div>
            </div>
            <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4"><Metric label={t.accuracy} value={`${score.accuracy}%`} /><Metric label={t.fluency} value={`${score.fluency}%`} /><Metric label={t.completion} value={`${score.completion}%`} /><Metric label={t.speed} value={`${score.wordsPerMinute} WPM`} /></div>
            <div className="mt-6 flex flex-col gap-3 border-t border-[#eadabb] pt-5 sm:flex-row">
              <button onClick={resetAttempt} className="flex flex-1 items-center justify-center gap-2 rounded-full border border-[#b42332] px-4 py-3 text-sm font-bold text-[#b42332]"><RotateCcw className="size-4" />{t.retry}</button>
              <button onClick={downloadScoreCard} className="flex flex-1 items-center justify-center rounded-full border border-[#b42332] px-4 py-3 text-sm font-bold text-[#b42332]">{language === "hi" ? "स्कोर कार्ड डाउनलोड" : "Download score card"}</button>
              <button onClick={share} className="flex flex-1 items-center justify-center gap-2 rounded-full bg-[#b42332] px-4 py-3 text-sm font-bold text-white"><Share2 className="size-4" />{t.share}</button>
            </div>
          </div> : <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-4 pt-1 sm:px-7">
              <p className="text-sm text-stone-600">{t.profileHelp}</p>
              {error && <p className="mt-3 rounded-xl bg-red-50 px-4 py-3 text-sm text-[#b42332]" role="alert"><Info className="mr-1 inline size-4" />{error}</p>}
              <div className="mt-5 grid gap-4 sm:grid-cols-2">
                <FormField label={t.name} error={errors.name}><input autoFocus value={details.name} onChange={(event) => setDetails({ ...details, name: event.target.value })} autoComplete="name" className={field} /></FormField>
                <FormField label={t.age} error={errors.age}><input value={details.age} onChange={(event) => setDetails({ ...details, age: event.target.value })} type="number" min="5" max="120" className={field} /></FormField>
                <FormField label={t.phone} error={errors.phone}><input value={details.phone} onChange={(event) => setDetails({ ...details, phone: event.target.value })} autoComplete="tel" inputMode="tel" placeholder="+91 98765 43210" className={field} /></FormField>
                <FormField label={t.email} error={errors.email}><input value={details.email} onChange={(event) => setDetails({ ...details, email: event.target.value })} autoComplete="email" type="email" className={field} /></FormField>
                <div className="sm:col-span-2"><FormField label={t.place} error={errors.place}><input value={details.place} onChange={(event) => setDetails({ ...details, place: event.target.value })} autoComplete="address-level2" className={field} /></FormField></div>
                <label className="flex items-start gap-3 text-xs leading-5 text-stone-600 sm:col-span-2"><input type="checkbox" disabled={transcriptSource !== "server"} checked={transcriptSource === "server" && details.leaderboardOptIn} onChange={event => setDetails({ ...details, leaderboardOptIn: event.target.checked })} className="mt-0.5 size-4 accent-[#b42332] disabled:opacity-40" /><span>{transcriptSource !== "server" ? (language === "hi" ? "Browser के अनुमानित स्कोर को leaderboard में शामिल नहीं किया जा सकता।" : "Unverified browser scores cannot be added to the leaderboard.") : (language === "hi" ? "अपना सर्वश्रेष्ठ स्कोर सूची में दिखाएँ। आपका पहला नाम लीडरबोर्ड पर दिखेगा।" : "Show my best score on the leaderboard. My first name will be shown publicly.")}</span></label>
                <p className="text-xs leading-5 text-stone-500 sm:col-span-2"><Info className="mr-1 inline size-3.5" />{t.privacy}</p>
              </div>
            </div>
            <div className="shrink-0 border-t border-[#eadabb] px-5 py-3.5 pb-[calc(0.875rem+env(safe-area-inset-bottom))] sm:px-7">
              <button disabled={isSaving} className="flex w-full items-center justify-center gap-2 rounded-full bg-[#b42332] px-5 py-3 text-sm font-bold text-white hover:bg-[#7e1421] disabled:cursor-wait disabled:opacity-60">{isSaving ? t.saving : t.view}</button>
            </div>
          </form>}
        </section>
      </div>}
      {status === "ready" && transcript && score.total > 0 && <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#e5b043]/70 bg-[#fffaf0] px-5 py-4">
        <p className="text-sm text-stone-700">{language === "hi" ? "आपका पिछला पाठ अभी सेव नहीं हुआ है।" : "Your last reading hasn't been saved yet."}</p>
        <button onClick={() => setStatus("details")} className="rounded-full bg-[#b42332] px-4 py-2 text-sm font-bold text-white hover:bg-[#7e1421]">{language === "hi" ? "जारी रखें →" : "Resume →"}</button>
      </div>}
      {status === "result" && <section className="mt-5 rounded-xl border border-[#e5b043]/70 bg-[#fffaf0] p-5  sm:p-7"><div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-start"><div><p className="flex items-center gap-2 text-xs font-bold tracking-[.16em] text-[#b42332]">{t.result}</p><h2 className="serif mt-2 text-3xl font-bold">{t.great}</h2></div><div className="rounded-2xl bg-[#b42332] px-6 py-4 text-center text-white"><p className="text-xs font-bold uppercase tracking-widest text-white/70">{t.score}</p><p className="serif text-4xl font-bold">{score.total}<span className="text-lg text-white/70">/100</span></p></div></div>{error && <p className="mt-4 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900" role="alert"><Info className="mr-1 inline size-4" />{error}</p>}<div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4"><Metric label={t.accuracy} value={`${score.accuracy}%`} /><Metric label={t.fluency} value={`${score.fluency}%`} /><Metric label={t.completion} value={`${score.completion}%`} /><Metric label={t.speed} value={`${score.wordsPerMinute} WPM`} /></div><div className="mt-6 flex flex-col gap-3 border-t border-[#eadabb] pt-5 sm:flex-row"><button onClick={resetAttempt} className="flex flex-1 items-center justify-center gap-2 rounded-full border border-[#b42332] px-4 py-3 text-sm font-bold text-[#b42332]"><RotateCcw className="size-4" />{t.retry}</button><button onClick={downloadScoreCard} className="flex flex-1 items-center justify-center rounded-full border border-[#b42332] px-4 py-3 text-sm font-bold text-[#b42332]">{language === "hi" ? "स्कोर कार्ड डाउनलोड" : "Download score card"}</button><button onClick={share} className="flex flex-1 items-center justify-center gap-2 rounded-full bg-[#b42332] px-4 py-3 text-sm font-bold text-white"><Share2 className="size-4" />{t.share}</button></div></section>}
    </section> : activeView === "quiz" ? <QuizTab hindi={language === "hi"} /> : activeView === "profile" ? <ReaderProfile hindi={language === "hi"} refresh={`${status}-${profileRefreshKey}`} onSignedOut={refreshSavedReader} /> : <ReaderDashboard view={activeView} hindi={language === "hi"} refresh={`${status}-${profileRefreshKey}`} onPractice={() => setActiveView("practice")} />}
    {status !== "details" && <nav className="mobile-reader-nav" aria-label={language === "hi" ? "मोबाइल नेविगेशन" : "Mobile navigation"}>
      {(["practice", "quiz", "leaderboard", "progress", "profile"] as View[]).map((view) => {
        const item = navConfig[view];
        return (
          <button key={view} disabled={busy} aria-current={activeView === view ? "page" : undefined} className={activeView === view ? "active" : ""} onClick={() => setActiveView(view)}>
            {item.icon}
            <span>{language === "hi" ? item.shortHi : item.shortEn}</span>
          </button>
        );
      })}
    </nav>}
  </main>;
}

function FormField({ label, error, children }: { label: string; error?: string; children: React.ReactNode }) {
  return <label className="block text-sm font-semibold text-stone-700">{label}{children}{error && <span className="mt-1 block text-xs font-medium text-[#b42332]">{error}</span>}</label>;
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div className="rounded-2xl border border-[#eadabb] bg-white px-4 py-3"><p className="text-xs font-semibold text-stone-500">{label}</p><p className="mt-1 text-xl font-bold text-stone-800">{value}</p></div>;
}
