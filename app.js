"use strict";

/* ==========================================================================
   제2종 전기차량 구술 연습 웹앱 - 메인 스크립트
   - 별도 서버, 로그인, DB 없이 정적 파일(questions.json)과 localStorage만 사용합니다.
   - GitHub Pages 하위 경로에서도 동작하도록 상대 경로(./questions.json)를 사용합니다.
   ========================================================================== */

const QUESTIONS_URL = "./questions.json";
const WAIT_SECONDS = 60; // 자동 진행 답변 대기 시간(초) 고정
const SPEECH_RATE = 1.05; // 음성 읽기 속도 1.05배 고정

/**
 * 표지 문제 데이터
 * - 화면 모드: 표지 그림을 보여 주고 "이름과 기능"을 말하게 합니다.
 * - 음성 모드: "OO 표지의 기능을 말하세요."를 읽어 주고 "기능"을 말하게 합니다.
 * - 표지를 추가하려면 아래 목록에 항목을 더하고 그림은 assets/signs 폴더에 넣으세요.
 */
const SIGN_DEFS = [
  {
    id: "sign-buffer-stop",
    name: "차막이 표지",
    image: "./assets/signs/buffer-stop.png",
    functions: [
      "본선 또는 주요한 측선의 끝 지점에 있는 차막이에 설치",
      "차량은 이 지점을 넘을 수 없다.",
    ],
  },
  {
    id: "sign-catenary-section",
    name: "전차선 구분 표지",
    image: "./assets/signs/catenary-section.png",
    functions: [
      "급전 구분 장치의 시작 지점에 설치",
      "운전 중 부득이한 사유로 정차할 경우, Pan이 전차선 구분 장치에 걸리지 않도록 하여야 한다.",
    ],
  },
  {
    id: "sign-catenary-end",
    name: "가선 종단 표지",
    image: "./assets/signs/catenary-end.png",
    functions: [
      "전차선로가 끝나는 지점을 표시할 필요가 있는 지점에 설치",
      "전동차는 가선 종단 표지를 넘어서 진행할 수 없다.",
    ],
  },
  {
    id: "sign-train-stop",
    name: "열차 정지 표지",
    image: "./assets/signs/train-stop.png",
    functions: [
      "정거장에서 열차 또는 구내 운전 차량이 상시 정차할 지점 표시",
      "열차 또는 차량은 설치 지점 전방에 정차하여야 한다.",
    ],
  },
  {
    id: "sign-vehicle-stop",
    name: "차량 정지 표지",
    image: "./assets/signs/vehicle-stop.png",
    functions: [
      "정거장에서 구내 운전 또는 입환 차량을 정지시키거나 운전 구간의 끝 지점을 표시할 필요가 있는 지점에 설치",
      "차량은 설치 지점 전방에 정차하여야 한다.",
    ],
  },
  {
    id: "sign-clearance-limit",
    name: "차량 접촉 한계 표지",
    image: "./assets/signs/clearance-limit.png",
    functions: [
      "선로가 분기 또는 교차하는 지점에는 선로상의 차량이 인접 선로를 운전하는 차량을 지장하지 않는 한계를 표시",
      "차량은 \"차량 접촉 한계 표지 내\"에 유치하여야 한다.",
    ],
  },
];

/**
 * 표지 정의를 일반 문제와 같은 형태의 객체로 바꿉니다.
 */
function buildSignQuestions() {
  return SIGN_DEFS.map((sign) => ({
    id: sign.id,
    question: "",
    answer: `표지 이름: ${sign.name}\n기능:\n${sign.functions.map((f) => `- ${f}`).join("\n")}`,
    note: "",
    images: [],
    isSign: true,
    signName: sign.name,
    signImage: sign.image,
  }));
}

/**
 * 현재 모드에 맞는 문제 문장을 반환합니다.
 */
function getQuestionText(question) {
  if (question.isSign) {
    return state.mode === "voice"
      ? `${question.signName}의 기능을 말하세요.`
      : "이 표지의 이름과 기능을 말하세요.";
  }
  return question.question;
}

/**
 * 앱 전체 상태를 하나의 객체에서 관리합니다.
 */
const state = {
  allQuestions: [], // questions.json에서 불러온 전체 문제 목록
  deck: [], // 현재 회차에 중복 없이 무작위로 섞인 문제 목록
  currentIndex: 0, // 현재 문제 번호(0부터 시작)

  mode: "screen", // "screen"(화면 모드) | "voice"(음성 모드)
  autoAdvance: true, // 자동 진행 여부 (기본값: 켜짐)
  includeSigns: true, // 표지 문제 포함 여부 (기본값: 포함)

  // 실행 상태: "loading" | "error" | "empty" | "idle" | "playing" | "paused" | "complete"
  runState: "loading",
  remainingSeconds: WAIT_SECONDS,
  isSpeaking: false, // 현재 음성을 읽는 중인지 여부
  pausedDuringSpeech: false, // 읽기 도중에 일시 정지했는지 여부

  isAnswerVisible: false, // 모범답안 표시 여부
  isQuestionTextVisible: false, // 음성 모드에서 문제 글 표시 여부

  timerId: null, // 1초 간격 타이머 ID
  speechToken: 0, // 이전 음성 콜백(onend/onerror)을 무시하기 위한 고유 토큰
  currentUtterance: null, // 일부 브라우저에서 가비지 컬렉션(GC)으로 onend가 누락되는 현상 방지

  speechSupported:
    "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined",
  koreanVoice: null, // 감지된 한국어 음성 객체
  voicesLoaded: false, // 브라우저 음성 목록 로드 여부

  notice: null, // { type: "warn" | "info", text: string } | null
  errorMessage: "",
};

/**
 * 자주 참조하는 DOM 요소를 미리 찾아 둡니다.
 */
const dom = {
  statusBadge: document.getElementById("statusBadge"),
  statusText: document.getElementById("statusText"),
  resetBtn: document.getElementById("resetBtn"),
  timerBadge: document.getElementById("timerBadge"),
  timerText: document.getElementById("timerText"),
  progressText: document.getElementById("progressText"),
  progressBar: document.getElementById("progressBar"),
  progressFill: document.getElementById("progressFill"),

  modeScreenBtn: document.getElementById("modeScreenBtn"),
  modeVoiceBtn: document.getElementById("modeVoiceBtn"),

  autoAdvanceToggle: document.getElementById("autoAdvanceToggle"),
  includeSignToggle: document.getElementById("includeSignToggle"),

  noticeBanner: document.getElementById("noticeBanner"),
  noticeIcon: document.getElementById("noticeIcon"),
  noticeMessage: document.getElementById("noticeMessage"),

  loadingState: document.getElementById("loadingState"),
  errorState: document.getElementById("errorState"),
  errorMessage: document.getElementById("errorMessage"),
  retryLoadBtn: document.getElementById("retryLoadBtn"),

  emptyState: document.getElementById("emptyState"),
  emptyTitle: document.getElementById("emptyTitle"),
  emptyDesc: document.getElementById("emptyDesc"),

  completeState: document.getElementById("completeState"),
  completeSummary: document.getElementById("completeSummary"),
  reshuffleBtn: document.getElementById("reshuffleBtn"),

  practiceArea: document.getElementById("practiceArea"),
  voicePlaceholder: document.getElementById("voicePlaceholder"),
  voicePlaceholderSub: document.getElementById("voicePlaceholderSub"),
  questionText: document.getElementById("questionText"),
  signImageWrap: document.getElementById("signImageWrap"),
  signImage: document.getElementById("signImage"),

  voiceControlsRow: document.getElementById("voiceControlsRow"),
  toggleQuestionTextBtn: document.getElementById("toggleQuestionTextBtn"),
  toggleQuestionTextLabel: document.getElementById("toggleQuestionTextLabel"),
  replayVoiceBtn: document.getElementById("replayVoiceBtn"),

  toggleAnswerBtn: document.getElementById("toggleAnswerBtn"),
  toggleAnswerLabel: document.getElementById("toggleAnswerLabel"),
  answerBox: document.getElementById("answerBox"),
  answerText: document.getElementById("answerText"),
  noteBox: document.getElementById("noteBox"),
  noteText: document.getElementById("noteText"),
  answerImages: document.getElementById("answerImages"),

  bottomControls: document.getElementById("bottomControls"),
  prevBtn: document.getElementById("prevBtn"),
  playPauseBtn: document.getElementById("playPauseBtn"),
  playPauseIcon: document.getElementById("playPauseIcon"),
  playPauseLabel: document.getElementById("playPauseLabel"),
  nextBtn: document.getElementById("nextBtn"),
};

/* ==========================================================================
   초기화 및 문제 데이터 불러오기
   ========================================================================== */

document.addEventListener("DOMContentLoaded", () => {
  initSpeechVoices();
  bindEvents();
  loadQuestions();
});

/**
 * 브라우저의 한국어 TTS 음성을 확인합니다.
 */
function initSpeechVoices() {
  if (!state.speechSupported) {
    state.voicesLoaded = true;
    return;
  }

  const updateVoices = () => {
    const voices = window.speechSynthesis.getVoices();
    if (voices.length > 0) {
      state.voicesLoaded = true;
      state.koreanVoice =
        voices.find((voice) => voice.lang.toLowerCase() === "ko-kr") ||
        voices.find((voice) => voice.lang.toLowerCase().startsWith("ko")) ||
        null;
      render();
    }
  };

  updateVoices();
  if (typeof window.speechSynthesis.addEventListener === "function") {
    window.speechSynthesis.addEventListener("voiceschanged", updateVoices);
  } else {
    window.speechSynthesis.onvoiceschanged = updateVoices;
  }
}

/**
 * questions.json 파일을 불러와 필수 필드를 검증합니다.
 */
async function loadQuestions() {
  stopTimerAndSpeech();
  state.runState = "loading";
  state.errorMessage = "";
  setNotice(null);
  render();

  try {
    const response = await fetch(QUESTIONS_URL, { cache: "no-store" });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} 오류가 발생했습니다.`);
    }

    const rawData = await response.json();
    if (!Array.isArray(rawData)) {
      throw new Error("questions.json의 최상위 구조가 배열([])이 아닙니다.");
    }

    const validQuestions = rawData
      .filter((item) => item && typeof item === "object")
      .map((item) => ({
        id: String(item.id ?? "").trim(),
        question: String(item.question ?? "").trim(),
        answer: String(item.answer ?? "").trim(),
        note: String(item.note ?? "").trim(),
        images: Array.isArray(item.images)
          ? item.images.map((src) => String(src ?? "").trim()).filter(Boolean)
          : [],
      }))
      .filter((item) => item.id && item.question && item.answer);

    state.allQuestions = validQuestions.concat(buildSignQuestions());

    // 앱 최초 진입 시에는 자동 재생하지 않고 대기(idle) 상태로 준비
    buildDeckAndResetSession();
  } catch (error) {
    console.error("문제 파일 로딩 실패:", error);
    state.runState = "error";
    if (window.location.protocol === "file:") {
      state.errorMessage =
        "HTML 파일을 직접 열면(file://) 브라우저 보안 정책으로 questions.json을 읽을 수 없습니다. 로컬 웹 서버 또는 GitHub Pages로 실행해 주세요.";
    } else {
      state.errorMessage = `questions.json을 불러오지 못했습니다. (${error.message})`;
    }
    render();
  }
}

/* ==========================================================================
   무작위 섞기(Fisher-Yates) 및 세션 관리
   ========================================================================== */

/**
 * 한 바퀴 동안 중복 없이 출제되도록 배열을 무작위로 섞습니다.
 */
function shuffleArray(items) {
  const copy = items.slice();
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const randomIndex = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[randomIndex]] = [copy[randomIndex], copy[i]];
  }
  return copy;
}

/**
 * 현재 [표지 문제 포함] 설정에 따른 기본 문제 목록을 반환합니다.
 */
function getBaseQuestions() {
  return state.includeSigns ? state.allQuestions : state.allQuestions.filter((q) => !q.isSign);
}

/**
 * 문제 덱을 새로 섞고 첫 문제 대기 상태로 초기화합니다.
 */
function buildDeckAndResetSession() {
  stopTimerAndSpeech();

  state.deck = shuffleArray(getBaseQuestions());
  state.currentIndex = 0;
  state.remainingSeconds = WAIT_SECONDS;
  state.pausedDuringSpeech = false;
  state.isAnswerVisible = false;
  state.isQuestionTextVisible = false;

  state.runState = state.deck.length === 0 ? "empty" : "idle";
  render();
}

function getCurrentQuestion() {
  if (state.deck.length === 0) return null;
  if (state.currentIndex < 0 || state.currentIndex >= state.deck.length) return null;
  return state.deck[state.currentIndex];
}

/* ==========================================================================
   타이머 및 음성(Web Speech API) 제어
   - 이동, 모드 전환, 일시 정지 시 기존 타이머와 음성을 항상 먼저 정리하여
     음성이 겹치거나 문제가 두 번 넘어가는 오류를 방지합니다.
   ========================================================================== */

function clearCountdownTimer() {
  if (state.timerId !== null) {
    window.clearInterval(state.timerId);
    state.timerId = null;
  }
}

function cancelSpeech() {
  state.speechToken += 1;
  state.isSpeaking = false;
  state.currentUtterance = null;
  if (state.speechSupported) {
    window.speechSynthesis.cancel();
  }
}

function stopTimerAndSpeech() {
  clearCountdownTimer();
  cancelSpeech();
}

/**
 * 고정 60초(또는 남은 대기 시간) 카운트다운을 시작합니다.
 */
function startCountdownTimer() {
  clearCountdownTimer();

  if (!state.autoAdvance) {
    return;
  }

  if (state.remainingSeconds <= 0) {
    handleTimerFinished();
    return;
  }

  state.timerId = window.setInterval(() => {
    if (state.runState !== "playing" || !state.autoAdvance) {
      clearCountdownTimer();
      return;
    }

    state.remainingSeconds -= 1;
    if (state.remainingSeconds <= 0) {
      state.remainingSeconds = 0;
      clearCountdownTimer();
      handleTimerFinished();
      return;
    }

    renderTimerAndStatus();
  }, 1000);
}

function handleTimerFinished() {
  if (state.runState !== "playing") return;
  advanceToNextQuestion({ fromAutoAdvance: true });
}

/**
 * 한국어 TTS가 "4-1."이나 "1."을 어색하게 읽지 않도록 문두 번호만 자연스럽게 다듬습니다.
 */
function formatQuestionForSpeech(text) {
  return String(text || "")
    .replace(/^(\d+)-(\d+)\.\s*/, "$1 다시 $2번, ")
    .replace(/^(\d+)\.\s*/, "$1번, ");
}

/**
 * 현재 문제를 한국어 음성으로 읽습니다. (모범답안은 읽지 않습니다.)
 */
function speakCurrentQuestion() {
  const current = getCurrentQuestion();
  if (!current) return;

  if (!state.speechSupported) {
    setNotice(
      "warn",
      "이 브라우저는 음성 읽기(speechSynthesis)를 지원하지 않습니다. [화면 모드]를 이용해 주세요."
    );
    state.runState = "idle";
    render();
    return;
  }

  clearCountdownTimer();
  state.speechToken += 1;
  if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
    window.speechSynthesis.cancel();
  }

  const myToken = state.speechToken;
  const utterance = new SpeechSynthesisUtterance(formatQuestionForSpeech(getQuestionText(current)));
  utterance.lang = "ko-KR";
  utterance.rate = SPEECH_RATE;
  if (state.koreanVoice) {
    utterance.voice = state.koreanVoice;
  }

  state.currentUtterance = utterance;
  state.isSpeaking = true;
  state.pausedDuringSpeech = false;

  utterance.onend = () => {
    if (myToken !== state.speechToken) return;

    state.isSpeaking = false;
    state.currentUtterance = null;

    if (state.runState !== "playing") {
      render();
      return;
    }

    // 음성 모드에서는 문제를 끝까지 읽은 뒤부터 대기 시간(60초) 계산
    if (state.autoAdvance) {
      startCountdownTimer();
    } else {
      state.runState = "idle";
    }
    render();
  };

  utterance.onerror = (event) => {
    if (myToken !== state.speechToken) return;

    state.isSpeaking = false;
    state.currentUtterance = null;

    if (event.error === "canceled" || event.error === "interrupted") {
      return;
    }

    console.warn("음성 재생 오류:", event.error);
    state.runState = "paused";
    state.pausedDuringSpeech = true;

    if (event.error === "not-allowed") {
      setNotice(
        "warn",
        "모바일 브라우저 정책으로 자동 음성 재생이 제한되었습니다. [재생] 버튼을 눌러 음성을 시작해 주세요."
      );
    } else {
      setNotice(
        "warn",
        "음성을 재생할 수 없습니다. 기기 소리 설정을 확인하거나 [화면 모드]를 이용해 주세요."
      );
    }
    render();
  };

  if (state.voicesLoaded && !state.koreanVoice) {
    setNotice(
      "warn",
      "기기에 한국어 음성이 감지되지 않았습니다. 소리가 나지 않으면 기기 TTS 설정을 확인하거나 [화면 모드]를 사용해 주세요."
    );
  }

  window.speechSynthesis.speak(utterance);
  render();
}

/* ==========================================================================
   사용자 조작 처리 (재생, 일시 정지, 이전/다음, 모드 전환)
   ========================================================================== */

function startOrResumePractice() {
  const current = getCurrentQuestion();
  if (!current) return;

  if (state.mode === "screen") {
    if (!state.autoAdvance) {
      setNotice(
        "info",
        "자동 진행이 꺼져 있습니다. [이전 문제] / [다음 문제]로 직접 이동하거나 자동 진행을 켜 주세요."
      );
      render();
      return;
    }

    setNotice(null);
    state.runState = "playing";
    startCountdownTimer();
    render();
    return;
  }

  // 음성 모드
  if (!state.speechSupported) {
    setNotice(
      "warn",
      "현재 브라우저는 음성 모드를 지원하지 않습니다. 상단에서 [화면 모드]로 전환해 주세요."
    );
    render();
    return;
  }

  const wasPaused = state.runState === "paused";
  const shouldRestartSpeech =
    state.runState === "idle" || (wasPaused && state.pausedDuringSpeech);

  setNotice(null);
  state.runState = "playing";

  if (shouldRestartSpeech) {
    // 처음 시작하거나 읽기 중 일시 정지했던 경우: 처음부터 다시 읽기
    state.remainingSeconds = WAIT_SECONDS;
    speakCurrentQuestion();
  } else if (wasPaused) {
    // 읽기가 끝난 뒤 카운트다운 중에 일시 정지했던 경우: 남은 시간 이어가기
    if (state.autoAdvance) {
      startCountdownTimer();
    } else {
      state.runState = "idle";
    }
    render();
  }
}

function pausePractice(options = {}) {
  const { fromBackground = false } = options;
  if (state.runState !== "playing") return;

  const wasSpeakingNow = state.isSpeaking;
  stopTimerAndSpeech();

  state.runState = "paused";
  state.pausedDuringSpeech = wasSpeakingNow;

  if (fromBackground) {
    const resumeGuide = wasSpeakingNow
      ? "돌아오신 뒤 [재생]을 누르면 현재 문제를 처음부터 다시 읽습니다."
      : "돌아오신 뒤 [재생]을 누르면 남은 시간을 이어서 진행합니다.";
    setNotice(
      "warn",
      `화면이 꺼지거나 다른 앱으로 이동하여 연습을 일시 정지했습니다. ${resumeGuide}`
    );
  } else if (wasSpeakingNow) {
    // 모바일 브라우저에서 speechSynthesis 중간 재개가 불안정하므로 처음부터 다시 읽는 대체 동작 안내
    setNotice(
      "info",
      "모바일 브라우저 호환을 위해 읽기 중 일시 정지 후 [재생] 시 현재 문제를 처음부터 다시 읽습니다."
    );
  } else {
    setNotice(
      "info",
      `일시 정지되었습니다. [재생]을 누르면 남은 ${state.remainingSeconds}초부터 이어집니다.`
    );
  }

  render();
}

function replayVoiceQuestion() {
  if (state.mode !== "voice" || !getCurrentQuestion()) return;

  stopTimerAndSpeech();
  state.remainingSeconds = WAIT_SECONDS;
  state.pausedDuringSpeech = false;
  state.runState = "playing";
  setNotice(null);
  speakCurrentQuestion();
}

function goToPreviousQuestion() {
  if (state.currentIndex <= 0 || state.deck.length === 0) return;

  const wasPlaying = state.runState === "playing";
  stopTimerAndSpeech();

  state.currentIndex -= 1;
  state.remainingSeconds = WAIT_SECONDS;
  state.pausedDuringSpeech = false;
  state.isAnswerVisible = false;
  state.isQuestionTextVisible = false;
  setNotice(null);

  if (wasPlaying) {
    beginCurrentQuestionAfterNavigation();
  } else {
    state.runState = "idle";
    render();
  }
}

function advanceToNextQuestion(options = {}) {
  const { fromAutoAdvance = false } = options;
  if (state.deck.length === 0) return;

  const wasPlaying = state.runState === "playing" || fromAutoAdvance;
  stopTimerAndSpeech();

  // 마지막 문제 이후에는 완료 화면 표시
  if (state.currentIndex >= state.deck.length - 1) {
    state.runState = "complete";
    state.remainingSeconds = WAIT_SECONDS;
    state.pausedDuringSpeech = false;
    state.isAnswerVisible = false;
    state.isQuestionTextVisible = false;
    setNotice(null);
    render();
    return;
  }

  state.currentIndex += 1;
  state.remainingSeconds = WAIT_SECONDS;
  state.pausedDuringSpeech = false;
  state.isAnswerVisible = false;
  state.isQuestionTextVisible = false;
  setNotice(null);

  if (wasPlaying) {
    beginCurrentQuestionAfterNavigation();
  } else {
    state.runState = "idle";
    render();
  }
}

function beginCurrentQuestionAfterNavigation() {
  if (state.mode === "screen") {
    if (state.autoAdvance) {
      state.runState = "playing";
      startCountdownTimer();
    } else {
      state.runState = "idle";
    }
    render();
    return;
  }

  if (!state.speechSupported) {
    state.runState = "idle";
    setNotice(
      "warn",
      "현재 브라우저는 음성 모드를 지원하지 않습니다. [화면 모드]를 이용해 주세요."
    );
    render();
    return;
  }

  state.runState = "playing";
  speakCurrentQuestion();
}

function switchMode(nextMode) {
  if (state.mode === nextMode) return;

  stopTimerAndSpeech();
  state.mode = nextMode;
  state.remainingSeconds = WAIT_SECONDS;
  state.pausedDuringSpeech = false;
  state.isQuestionTextVisible = false;

  if (state.runState === "playing" || state.runState === "paused") {
    state.runState = "idle";
  }

  if (nextMode === "voice" && !state.speechSupported) {
    setNotice(
      "warn",
      "이 브라우저는 음성 읽기(speechSynthesis)를 지원하지 않습니다. [화면 모드]를 사용해 주세요."
    );
  } else if (nextMode === "voice" && state.voicesLoaded && !state.koreanVoice) {
    setNotice(
      "warn",
      "기기에 한국어 음성이 감지되지 않았습니다. 소리가 나지 않으면 [화면 모드]를 이용해 주세요."
    );
  } else {
    setNotice(null);
  }

  render();
}

function setNotice(type, text) {
  state.notice = type && text ? { type, text } : null;
}

/* ==========================================================================
   이벤트 연결
   ========================================================================== */

function bindEvents() {
  dom.resetBtn.addEventListener("click", () => {
    setNotice(null);
    buildDeckAndResetSession();
  });

  dom.retryLoadBtn.addEventListener("click", () => {
    loadQuestions();
  });

  dom.modeScreenBtn.addEventListener("click", () => switchMode("screen"));
  dom.modeVoiceBtn.addEventListener("click", () => switchMode("voice"));

  dom.autoAdvanceToggle.addEventListener("change", (event) => {
    state.autoAdvance = event.target.checked;
    if (!state.autoAdvance) {
      clearCountdownTimer();
      state.remainingSeconds = WAIT_SECONDS;
      if ((state.runState === "playing" && !state.isSpeaking) || state.runState === "paused") {
        state.runState = "idle";
        state.pausedDuringSpeech = false;
      }
      setNotice("info", "자동 진행이 꺼졌습니다. [다음 문제] 버튼으로 직접 이동할 수 있습니다.");
    } else {
      setNotice(null);
      if (state.runState === "playing" && state.mode === "screen") {
        startCountdownTimer();
      }
    }
    render();
  });

  dom.includeSignToggle.addEventListener("change", (event) => {
    state.includeSigns = event.target.checked;
    setNotice(null);
    buildDeckAndResetSession();
  });

  dom.toggleQuestionTextBtn.addEventListener("click", () => {
    state.isQuestionTextVisible = !state.isQuestionTextVisible;
    renderPracticeCard();
  });

  dom.replayVoiceBtn.addEventListener("click", () => {
    replayVoiceQuestion();
  });

  dom.toggleAnswerBtn.addEventListener("click", () => {
    state.isAnswerVisible = !state.isAnswerVisible;
    renderPracticeCard();
  });

  dom.prevBtn.addEventListener("click", () => {
    goToPreviousQuestion();
  });

  dom.nextBtn.addEventListener("click", () => {
    advanceToNextQuestion({ fromAutoAdvance: false });
  });

  dom.playPauseBtn.addEventListener("click", () => {
    if (state.runState === "playing") {
      pausePractice({ fromBackground: false });
    } else if (state.runState === "idle" || state.runState === "paused") {
      startOrResumePractice();
    }
  });

  dom.reshuffleBtn.addEventListener("click", () => {
    setNotice(null);
    buildDeckAndResetSession();
  });

  // 모바일 화면 꺼짐 또는 다른 앱 이동 시 일시 정지 (복귀 후 사용자가 직접 재생)
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && state.runState === "playing") {
      pausePractice({ fromBackground: true });
    }
  });

  window.addEventListener("pagehide", () => {
    if (state.runState === "playing") {
      pausePractice({ fromBackground: true });
    }
  });

  // 키보드 조작 지원
  document.addEventListener("keydown", (event) => {
    const tag = event.target && event.target.tagName ? event.target.tagName.toLowerCase() : "";
    const isInteractiveTarget =
      tag === "button" || tag === "input" || tag === "select" || tag === "textarea" || tag === "a";

    if (event.key === "ArrowLeft" && !dom.prevBtn.disabled) {
      event.preventDefault();
      goToPreviousQuestion();
    } else if (event.key === "ArrowRight" && !dom.nextBtn.disabled) {
      event.preventDefault();
      advanceToNextQuestion({ fromAutoAdvance: false });
    } else if (event.code === "Space" && !isInteractiveTarget && !dom.playPauseBtn.disabled) {
      event.preventDefault();
      dom.playPauseBtn.click();
    }
  });
}

/* ==========================================================================
   화면 렌더링
   ========================================================================== */

function render() {
  renderHeaderAndSettings();
  renderNotice();
  renderStage();
  renderBottomControls();
}

function renderTimerAndStatus() {
  dom.statusBadge.className = "status-badge";
  if (state.runState === "playing") {
    dom.statusBadge.classList.add("status-playing");
    dom.statusText.textContent = state.isSpeaking ? "읽는 중" : "진행 중";
  } else if (state.runState === "paused") {
    dom.statusBadge.classList.add("status-paused");
    dom.statusText.textContent = "일시 정지";
  } else if (state.runState === "complete") {
    dom.statusBadge.classList.add("status-complete");
    dom.statusText.textContent = "완료";
  } else if (state.runState === "error") {
    dom.statusBadge.classList.add("status-error");
    dom.statusText.textContent = "오류";
  } else {
    dom.statusBadge.classList.add("status-idle");
    dom.statusText.textContent = state.runState === "loading" ? "불러오는 중" : "대기 중";
  }

  if (!state.autoAdvance) {
    dom.timerText.textContent = "수동";
    dom.timerBadge.classList.remove("is-urgent");
  } else {
    dom.timerText.textContent = `${state.remainingSeconds}초`;
    dom.timerBadge.classList.toggle(
      "is-urgent",
      state.runState === "playing" && !state.isSpeaking && state.remainingSeconds <= 10
    );
  }
}

function renderHeaderAndSettings() {
  renderTimerAndStatus();

  const total = state.deck.length;
  const currentNum =
    total === 0
      ? 0
      : state.runState === "complete"
        ? total
        : Math.min(state.currentIndex + 1, total);

  dom.progressText.textContent = `${currentNum} / ${total}`;

  const percent = total > 0 ? Math.round((currentNum / total) * 100) : 0;
  dom.progressFill.style.width = `${percent}%`;
  dom.progressBar.setAttribute("aria-valuenow", String(percent));

  const isScreen = state.mode === "screen";
  dom.modeScreenBtn.classList.toggle("is-active", isScreen);
  dom.modeScreenBtn.setAttribute("aria-pressed", String(isScreen));
  dom.modeVoiceBtn.classList.toggle("is-active", !isScreen);
  dom.modeVoiceBtn.setAttribute("aria-pressed", String(!isScreen));

  dom.autoAdvanceToggle.checked = state.autoAdvance;
  dom.includeSignToggle.checked = state.includeSigns;
  dom.resetBtn.disabled = state.runState === "loading" || state.runState === "error";
}

function renderNotice() {
  if (!state.notice) {
    dom.noticeBanner.hidden = true;
    return;
  }
  dom.noticeBanner.hidden = false;
  dom.noticeBanner.classList.toggle("is-info", state.notice.type === "info");
  dom.noticeIcon.textContent = state.notice.type === "info" ? "ℹ️" : "⚠️";
  dom.noticeMessage.textContent = state.notice.text;
}

function renderStage() {
  dom.loadingState.hidden = state.runState !== "loading";
  dom.errorState.hidden = state.runState !== "error";
  dom.emptyState.hidden = state.runState !== "empty";
  dom.completeState.hidden = state.runState !== "complete";

  const isPracticing =
    state.runState === "idle" ||
    state.runState === "playing" ||
    state.runState === "paused";
  dom.practiceArea.hidden = !isPracticing;

  if (state.runState === "error") {
    dom.errorMessage.textContent = state.errorMessage;
    return;
  }

  if (state.runState === "empty") {
    dom.emptyTitle.textContent = "등록된 문제가 없습니다";
    dom.emptyDesc.textContent =
      "questions.json 파일에 유효한 문제 항목이 있는지 확인해 주세요.";
    return;
  }

  if (state.runState === "complete") {
    dom.completeSummary.textContent = `전체 ${state.deck.length}문제를 모두 확인했습니다. 다시 섞어서 처음부터 연습할 수 있습니다.`;
    return;
  }

  if (isPracticing) {
    renderPracticeCard();
  }
}

function renderPracticeCard() {
  const current = getCurrentQuestion();
  if (!current) return;


  const isVoiceMode = state.mode === "voice";
  dom.voiceControlsRow.hidden = !isVoiceMode;

  if (isVoiceMode) {
    const showText = state.isQuestionTextVisible;
    dom.questionText.hidden = !showText;
    dom.voicePlaceholder.hidden = showText;

    if (!showText) {
      if (state.runState === "playing" && state.isSpeaking) {
        dom.voicePlaceholderSub.textContent = "문제를 읽고 있습니다. 끝난 뒤 60초가 시작됩니다.";
      } else if (state.runState === "playing") {
        dom.voicePlaceholderSub.textContent = "음성 읽기가 끝났습니다. 제한 시간 내에 구술로 답변해 보세요.";
      } else if (state.runState === "paused") {
        dom.voicePlaceholderSub.textContent = state.pausedDuringSpeech
          ? "읽기 중 일시 정지되었습니다. [재생]을 누르면 처음부터 다시 읽습니다."
          : "일시 정지되었습니다. [재생]을 누르면 남은 시간을 이어갑니다.";
      } else {
        dom.voicePlaceholderSub.textContent =
          "[연습 시작] 또는 [재생]을 누르면 문제를 한국어로 읽어 드립니다.";
      }
    }

    dom.toggleQuestionTextBtn.setAttribute("aria-expanded", String(showText));
    dom.toggleQuestionTextLabel.textContent = showText ? "문제 글 숨기기" : "문제 글 보기";
    dom.replayVoiceBtn.disabled = !state.speechSupported;
  } else {
    dom.voicePlaceholder.hidden = true;
    dom.questionText.hidden = false;
  }

  dom.questionText.textContent = getQuestionText(current);

  // 표지 그림은 화면 모드에서만 문제로 보여 줍니다. (음성 모드에서는 이름이 답을 알려 주지 않도록 숨김)
  const showSignImage = Boolean(current.isSign) && state.mode === "screen";
  dom.signImageWrap.hidden = !showSignImage;
  if (showSignImage) {
    dom.signImage.src = current.signImage;
    dom.signImage.alt = "표지 그림";
  }

  dom.toggleAnswerBtn.setAttribute("aria-expanded", String(state.isAnswerVisible));
  dom.toggleAnswerLabel.textContent = state.isAnswerVisible ? "답안 숨기기" : "답안 보기";
  dom.answerBox.hidden = !state.isAnswerVisible;
  dom.answerText.textContent = current.answer;
  dom.answerText.style.whiteSpace = current.isSign ? "pre-line" : "";

  if (current.note) {
    dom.noteText.textContent = current.note;
    dom.noteBox.hidden = false;
  } else {
    dom.noteText.textContent = "";
    dom.noteBox.hidden = true;
  }

  dom.answerImages.innerHTML = "";
  // 표지 문제는 음성 모드에서 답안을 볼 때 표지 그림을 함께 보여 줍니다.
  const answerImageList = current.isSign
    ? state.mode === "voice"
      ? [current.signImage]
      : []
    : current.images;
  if (Array.isArray(answerImageList) && answerImageList.length > 0) {
    answerImageList.forEach((src, index) => {
      const img = document.createElement("img");
      img.src = src;
      img.alt = current.isSign
        ? `${current.signName} 그림`
        : `${current.question} 참고 그림 ${index + 1}`;
      img.className = "answer-image";
      img.loading = "lazy";
      dom.answerImages.appendChild(img);
    });
    dom.answerImages.hidden = false;
  } else {
    dom.answerImages.hidden = true;
  }
}

function renderBottomControls() {
  const current = getCurrentQuestion();
  const isPracticing =
    state.runState === "idle" ||
    state.runState === "playing" ||
    state.runState === "paused";

  dom.bottomControls.hidden = !isPracticing;
  if (!isPracticing || !current) return;

  dom.prevBtn.disabled = state.currentIndex <= 0;
  dom.nextBtn.disabled = false;

  if (state.runState === "playing") {
    dom.playPauseIcon.textContent = "⏸";
    dom.playPauseLabel.textContent = "일시 정지";
    dom.playPauseBtn.disabled = false;
  } else if (state.runState === "paused") {
    dom.playPauseIcon.textContent = "▶";
    dom.playPauseLabel.textContent = "재생";
    dom.playPauseBtn.disabled = false;
  } else {
    dom.playPauseIcon.textContent = "▶";
    dom.playPauseLabel.textContent =
      state.mode === "screen" && !state.autoAdvance ? "수동 진행 중" : "연습 시작";
    dom.playPauseBtn.disabled = state.mode === "screen" && !state.autoAdvance;
  }
}
