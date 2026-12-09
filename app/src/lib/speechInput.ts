// docs/16 — a thin wrapper around the browser's built-in speech-to-text
// (Web Speech API), used purely to fill EntryZone's existing typed-text
// field. Voice never gets a separate parse path: whatever lands in the
// text field goes through the same Tier 1 parser (parser.ts) typed input
// already does.
//
// Not declared in every TS lib.dom target and never prefixed consistently
// across browsers, so this hand-rolls the handful of members actually
// used rather than depending on ambient ones being present.
//
// Worth knowing, not a blocker: despite costing nothing on our side,
// most browsers' built-in recognizer still round-trips through the
// browser vendor's own cloud service — this isn't genuinely offline
// speech-to-text, just free of *our* AI cost. A fully offline in-browser
// model is a much bigger undertaking, out of scope here.
//
// docs/73 D269: the Android app uses the native recognizer instead
// (@capacitor-community/speech-recognition), since Android's WebView has
// no Web Speech. The iOS app keeps WebKit's (the plugin can't join its
// Swift Package Manager project, see capacitor.config.ts). Both paths
// listen in the Voice language setting's language (voiceLanguage.ts) and
// report errors with the Web Speech API's codes.

import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { SpeechRecognition as NativeSpeech } from '@capacitor-community/speech-recognition';
import { currentSpeechTag } from './voiceLanguage';
import { startVoiceLog } from './voiceLog';
import { isIosUserAgent } from './installMode';

const isIosDevice = () => typeof navigator !== 'undefined' && isIosUserAgent(navigator.userAgent ?? '', navigator.maxTouchPoints ?? 0);

// docs/16 D339 — the iOS app's own speech plugin (ios/App/App/
// FlowtabSpeech.swift), Apple's recognizer instead of WebKit's. Same
// shape as the Android plugin, plus "partialResults" while listening.
interface FlowtabSpeechPlugin {
  checkPermissions(): Promise<{ speechRecognition: string }>;
  requestPermissions(): Promise<{ speechRecognition: string }>;
  start(options: { language: string }): Promise<{ matches?: string[] }>;
  stop(): Promise<void>;
  abort(): Promise<void>;
  addListener(event: 'partialResults', fn: (data: { text: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: 'audioStart', fn: () => void): Promise<PluginListenerHandle>;
}
const IosSpeech = registerPlugin<FlowtabSpeechPlugin>('FlowtabSpeech');
// An iOS build from before the plugin falls back to WebKit's.
const isIosNativeSpeech = () => Capacitor.getPlatform() === 'ios' && Capacitor.isPluginAvailable('FlowtabSpeech');

interface SpeechRecognitionResultLike {
  0: { transcript: string };
  isFinal?: boolean;
}
interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}
// Progress events, only recorded in the voice log (voiceLog.ts).
const PROGRESS_EVENTS = ['audiostart', 'soundstart', 'speechstart', 'speechend', 'soundend', 'audioend'] as const;
type ProgressHandlers = { [K in (typeof PROGRESS_EVENTS)[number] as `on${K}`]?: (() => void) | null };

interface SpeechRecognitionLike extends ProgressHandlers {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  const w = window as unknown as { SpeechRecognition?: SpeechRecognitionCtor; webkitSpeechRecognition?: SpeechRecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const isNativeSpeech = () => Capacitor.getPlatform() === 'android';

export function isSpeechInputSupported(): boolean {
  return typeof window !== 'undefined' && (isNativeSpeech() || isIosNativeSpeech() || getSpeechRecognitionCtor() !== null);
}

export interface SpeechInputHandlers {
  onResult: (transcript: string) => void;
  // What's been heard so far, while still listening (web path only).
  onInterim?: (transcript: string) => void;
  onError?: (error: string) => void;
  onEnd?: () => void;
}

// docs/16 D337 (supersedes D149's reuse): a fresh recognizer per tap.
// D149 kept one instance for the life of the page so Safari wouldn't
// re-ask for the mic, and only threw it away after a failed session. On
// real devices (2026-12-09) a kept instance, after a success, a Cancel or
// a language pause alike, could start "listening" and never answer again
// until the app was restarted. A fresh instance can mean one more
// permission prompt in the iPhone home-screen PWA; the iOS app's
// permission is the app's own, so it doesn't ask again.
function newRecognition(): SpeechRecognitionLike | null {
  const Ctor = getSpeechRecognitionCtor();
  if (!Ctor) return null;
  const recognition = new Ctor();
  recognition.lang = currentSpeechTag();
  // docs/16 D338: continuous, with interim results, so a pause mid-
  // sentence ("two hundred… fifteen twenty-three") doesn't end the try.
  // The session ends on our own silence timer, Done, or the time limit.
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;
  return recognition;
}

// The session listening right now, if any. A new one aborts it first:
// WebKit runs one recognizer per page, and an old one still winding down
// can hold it.
let activeRecognition: SpeechRecognitionLike | null = null;

// After something was heard, this long without a new word ends the try.
export const SILENCE_MS = 2_000;
// After stop(), how long to wait for the recognizer's own end before
// going with what was heard (iOS doesn't always send it).
const STOP_GRACE_MS = 1_500;

// Continuous sessions report a list of segments. Most browsers send each
// once, but iOS Safari has been seen repeating earlier words inside a
// later segment, so a segment that already contains everything so far
// replaces it instead of being appended twice.
export function joinSegments(segments: readonly string[]): string {
  let text = '';
  for (const raw of segments) {
    const part = raw.trim();
    if (!part) continue;
    const lower = text.toLowerCase();
    if (!text || part.toLowerCase().startsWith(lower)) text = part;
    else if (!lower.endsWith(part.toLowerCase())) text = `${text} ${part}`;
  }
  return text;
}

// A session that never answers (no result, no error, no end) is given up
// after this long. What was heard by then still counts.
export const SESSION_TIMEOUT_MS = 15_000;

// docs/16 D161 tried priming with a getUserMedia call before ever
// touching SpeechRecognition, on the theory that its grant persists per-
// origin on Safari where SpeechRecognition's own doesn't (D149's
// diagnosis) — tested on a real iPhone (PWA build) 2026-08-19: the
// prompt still appeared on every app open. Reverted rather than keep the
// added async plumbing for a mitigation confirmed not to work; see
// docs/16 for the full note and what's now believed to actually be going
// on (likely a broader iOS standalone-PWA permission-persistence
// limitation, not something either reuse-the-instance or prime-with-
// getUserMedia can fix from the web side).

// The plugin's Android error texts (its SpeechRecognition.java), mapped
// onto the Web Speech API's error codes so callers handle one set.
function nativeErrorCode(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  if (/permission/i.test(message)) return 'not-allowed';
  if (/network|server/i.test(message)) return 'network';
  if (/no match|no speech/i.test(message)) return 'no-speech';
  if (/not available/i.test(message)) return 'service-not-allowed';
  return 'unknown';
}

// Whether a native session is listening right now: a new one stops it
// first, so the plugin's recognizer isn't asked to start while busy.
let nativeActive = false;

function startNativeSpeech(handlers: SpeechInputHandlers): { stop: () => void; abort: () => void } {
  const language = currentSpeechTag();
  const log = startVoiceLog('native', language);
  let settled = false;
  let aborted = false;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Same contract as the web path: exactly one onResult/onError, then
  // onEnd. An aborted session only ends.
  const finish = (error: string | null, transcript?: string) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    nativeActive = false;
    if (!aborted) {
      if (transcript) handlers.onResult(transcript);
      // Stopped by the user before anything was heard: nothing to report.
      else if (error) handlers.onError?.(error === 'no-speech' && stopped ? 'aborted' : error);
    }
    handlers.onEnd?.();
  };
  void (async () => {
    try {
      // Not awaited: the plugin never resolves stop() (its Android code
      // doesn't), but it runs calls in order, so this still lands first.
      if (nativeActive) {
        log('stopped previous');
        void NativeSpeech.stop().catch(() => {});
      }
      let permission = (await NativeSpeech.checkPermissions()).speechRecognition;
      log(`permission ${permission}`);
      if (permission !== 'granted') {
        permission = (await NativeSpeech.requestPermissions()).speechRecognition;
        log(`permission ${permission}`);
      }
      if (permission !== 'granted') return finish('not-allowed');
      if (aborted) return finish(null);
      nativeActive = true;
      // The plugin's start() only settles when Android's recognizer
      // answers; one that never does would leave voice stuck until the
      // app restarts. Counted from here, after any permission prompt.
      timer = setTimeout(() => {
        if (settled) return;
        log('timeout');
        finish('no-speech');
        void NativeSpeech.stop().catch(() => {});
      }, SESSION_TIMEOUT_MS);
      const { matches } = await NativeSpeech.start({
        language,
        maxResults: 1,
        partialResults: false,
        popup: false,
      });
      log(matches?.[0] ? 'result' : 'no match');
      finish(matches?.[0] ? null : 'no-speech', matches?.[0]);
    } catch (err) {
      const code = nativeErrorCode(err);
      // The plugin's own text, never what was said: it tells "busy" from
      // "client error" from a missing language when code is 'unknown'.
      log(`error ${code} (${err instanceof Error ? err.message : String(err)})`);
      finish(code);
    }
  })();
  return {
    stop: () => {
      stopped = true;
      log('stop');
      void NativeSpeech.stop().catch(() => {});
    },
    abort: () => {
      aborted = true;
      log('cancelled');
      void NativeSpeech.stop().catch(() => {});
      finish(null);
    },
  };
}

function startIosSpeech(handlers: SpeechInputHandlers): { stop: () => void; abort: () => void } {
  const language = currentSpeechTag();
  const log = startVoiceLog('ios', language);
  let settled = false;
  let aborted = false;
  let stopped = false;
  let heard = '';
  let partials = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let silence: ReturnType<typeof setTimeout> | undefined;
  let grace: ReturnType<typeof setTimeout> | undefined;
  const listeners: PluginListenerHandle[] = [];
  const finish = (error: string | null) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    clearTimeout(silence);
    clearTimeout(grace);
    for (const l of listeners) void l.remove();
    if (!aborted) {
      if (heard) handlers.onResult(heard);
      // Stopped by the user before anything was heard: nothing to report.
      else if (error) handlers.onError?.(error === 'no-speech' && stopped ? 'aborted' : error);
    }
    handlers.onEnd?.();
  };
  // Same as the web path: end listening, let the final words arrive, and
  // go with what was heard if they don't.
  const wrapUp = (reason: string) => {
    if (settled || grace) return;
    log(reason);
    clearTimeout(silence);
    void IosSpeech.stop().catch(() => {});
    grace = setTimeout(() => {
      log('no end after stop');
      void IosSpeech.abort().catch(() => {});
      finish('no-speech');
    }, STOP_GRACE_MS);
  };
  void (async () => {
    try {
      let permission = (await IosSpeech.checkPermissions()).speechRecognition;
      log(`permission ${permission}`);
      if (permission !== 'granted') {
        permission = (await IosSpeech.requestPermissions()).speechRecognition;
        log(`permission ${permission}`);
      }
      if (permission !== 'granted') return finish('not-allowed');
      if (aborted) return finish(null);
      listeners.push(
        await IosSpeech.addListener('audioStart', () => log('audiostart')),
        await IosSpeech.addListener('partialResults', ({ text }) => {
          if (settled || !text) return;
          if (++partials <= 3) log('result');
          heard = text;
          handlers.onInterim?.(text);
          if (grace) return;
          clearTimeout(silence);
          silence = setTimeout(() => wrapUp('silence'), SILENCE_MS);
        }),
      );
      timer = setTimeout(() => {
        if (settled) return;
        log('timeout');
        void IosSpeech.abort().catch(() => {});
        finish('no-speech');
      }, SESSION_TIMEOUT_MS);
      const { matches } = await IosSpeech.start({ language });
      if (matches?.[0]) heard = matches[0];
      log('end');
      finish('no-speech');
    } catch (err) {
      const code = (err as { code?: string }).code ?? 'unknown';
      // The plugin's own text, never what was said.
      log(`error ${code} (${err instanceof Error ? err.message : String(err)})`);
      finish(code);
    }
  })();
  return {
    stop: () => {
      stopped = true;
      wrapUp('stop');
    },
    abort: () => {
      aborted = true;
      log('cancelled');
      void IosSpeech.abort().catch(() => {});
      finish(null);
    },
  };
}

export function startSpeechInput(handlers: SpeechInputHandlers): { stop: () => void; abort: () => void } | null {
  if (isNativeSpeech()) return startNativeSpeech(handlers);
  if (isIosNativeSpeech()) return startIosSpeech(handlers);
  if (isClassicVoice()) return startClassicSpeech(handlers);
  return startWebSpeech(handlers);
}

// "Classic voice" (About, a test switch; docs/16 D341): web voice driven
// the way the first versions did (August–October 2026), to find out on a
// real iPhone whether our later changes or iOS itself made WebKit go deaf
// after the first try. One recognizer reused for every tap (D149), not
// continuous, no interim results, stopped as soon as a result arrives.
// Only the voice log and the 15s limit are new.
const CLASSIC_KEY = 'flowtab:voice-classic';

export function isClassicVoice(): boolean {
  try {
    return localStorage.getItem(CLASSIC_KEY) === '1';
  } catch {
    return false;
  }
}

export function setClassicVoice(on: boolean) {
  try {
    if (on) localStorage.setItem(CLASSIC_KEY, '1');
    else localStorage.removeItem(CLASSIC_KEY);
  } catch {
    // No storage: the switch just doesn't stick.
  }
}

let classicRecognition: SpeechRecognitionLike | null = null;

function startClassicSpeech(handlers: SpeechInputHandlers): { stop: () => void; abort: () => void } | null {
  const Ctor = getSpeechRecognitionCtor();
  if (!Ctor) return null;
  const reused = classicRecognition !== null;
  const configure = (r: SpeechRecognitionLike) => {
    r.lang = currentSpeechTag();
    r.continuous = false;
    r.interimResults = false;
    r.maxAlternatives = 1;
    return r;
  };
  let recognition = configure(classicRecognition ?? new Ctor());
  const log = startVoiceLog('web', recognition.lang);
  log(reused ? 'classic reused' : 'classic new');

  let settled = false;
  let gotResult = false;
  let userAborted = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const finish = (error: string | null) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    if (error) handlers.onError?.(error);
    handlers.onEnd?.();
  };
  // Handlers are replaced on every tap, as in the first versions; a
  // finished session's late events find `settled` and do nothing.
  const attach = (r: SpeechRecognitionLike) => {
    for (const name of PROGRESS_EVENTS) r[`on${name}`] = () => log(name);
    r.onresult = (event) => {
      log('result');
      if (settled) return;
      gotResult = true;
      r.stop();
      handlers.onResult(event.results[0]?.[0]?.transcript ?? '');
      finish(null);
    };
    r.onerror = (event) => {
      log(`error ${event.error}`);
      finish(event.error);
    };
    r.onend = () => {
      log('end');
      finish(gotResult ? null : userAborted ? 'aborted' : 'no-speech');
    };
  };

  attach(recognition);
  classicRecognition = recognition;
  try {
    recognition.start();
  } catch (err) {
    // Still busy ending its last session: a fresh one, as in the first
    // versions.
    log(`start threw ${err instanceof Error ? err.name : ''}`.trim());
    log('classic new');
    recognition.onresult = recognition.onerror = recognition.onend = null;
    recognition = configure(new Ctor());
    attach(recognition);
    classicRecognition = recognition;
    try {
      recognition.start();
    } catch {
      log('start threw again');
      finish('unknown');
      return null;
    }
  }
  const session = recognition;
  if (!settled) {
    timer = setTimeout(() => {
      if (settled) return;
      log('timeout');
      finish('no-speech');
      try {
        session.abort();
      } catch {
        // Already ended.
      }
    }, SESSION_TIMEOUT_MS);
  }

  return {
    stop: () => {
      log('stop');
      session.stop();
    },
    abort: () => {
      userAborted = true;
      log('cancelled');
      session.abort();
    },
  };
}

// How many web sessions this page has started; see resetCapture().
let webSessions = 0;

// docs/16 D340 — WebKit's recognizer can stop hearing after its first
// session until the page reloads (voice log, 2026-12-09: the mic opened,
// no speech was ever detected). Opening and closing the mic through
// getUserMedia first is an attempt to reset its audio capture for the
// iPhone PWA (the iOS app uses its own plugin, D339). Not known to work;
// it may also ask for the mic. Never waits more than 1.5s.
async function resetCapture(log: (event: string) => void): Promise<void> {
  const pending = navigator.mediaDevices?.getUserMedia?.({ audio: true });
  if (!pending) return;
  // Whenever it arrives, even after the wait below gave up, the mic goes
  // straight off again.
  pending.then(
    (stream) => stream.getTracks().forEach((track) => track.stop()),
    () => {},
  );
  let done = false;
  await Promise.race([
    pending.then(
      () => log('capture reset'),
      (err: unknown) => log(`capture reset failed (${err instanceof Error ? err.name : 'error'})`),
    ),
    new Promise<void>((resolve) => setTimeout(resolve, 1_500)).then(() => {
      if (!done) log('capture reset slow');
    }),
  ]);
  done = true;
}

function startWebSpeech(handlers: SpeechInputHandlers): { stop: () => void; abort: () => void } | null {
  const recognition = newRecognition();
  if (!recognition) return null;
  const log = startVoiceLog('web', recognition.lang);
  if (activeRecognition) {
    log('aborted previous');
    try {
      activeRecognition.abort();
    } catch {
      // Already ended.
    }
  }
  activeRecognition = recognition;

  // `settled` keeps late events (an end after an error, an abort's own
  // events) from reaching the caller twice.
  let settled = false;
  let heard = '';
  let userAborted = false;
  let userStopped = false;
  let sawSpeech = false;
  let started = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let silence: ReturnType<typeof setTimeout> | undefined;
  let grace: ReturnType<typeof setTimeout> | undefined;
  const finish = (error: string | null) => {
    if (settled) return;
    settled = true;
    // On iPhone, a try that never detected any sound is WebKit gone deaf
    // (D340), not someone who said nothing in time: the caller can offer
    // a reload. Can be a false alarm for a try nobody spoke into.
    if (error === 'no-speech' && !sawSpeech && !userStopped && !userAborted && isIosDevice()) error = 'no-audio';
    clearTimeout(timer);
    clearTimeout(silence);
    clearTimeout(grace);
    if (activeRecognition === recognition) activeRecognition = null;
    if (heard && !userAborted) handlers.onResult(heard);
    // Stopped by the user before anything was heard: nothing to report.
    else if (error) handlers.onError?.(error === 'no-speech' && userStopped ? 'aborted' : error);
    handlers.onEnd?.();
  };
  // Ends listening and lets the recognizer send its last words; if its
  // end doesn't come, what was heard is used anyway.
  const wrapUp = (reason: string) => {
    if (settled || grace) return;
    log(reason);
    clearTimeout(silence);
    try {
      recognition.stop();
    } catch {
      // Already ended.
    }
    grace = setTimeout(() => {
      log('no end after stop');
      finish('no-speech');
      try {
        recognition.abort();
      } catch {
        // Already dead.
      }
    }, STOP_GRACE_MS);
  };
  for (const name of PROGRESS_EVENTS) recognition[`on${name}`] = () => log(name);
  recognition.onspeechstart = () => {
    sawSpeech = true;
    log('speechstart');
  };
  let resultEvents = 0;
  recognition.onresult = (event) => {
    sawSpeech = true;
    // Only the first few, so a long session doesn't fill the log.
    if (++resultEvents <= 3) log('result');
    if (settled) return;
    const segments = Array.from({ length: event.results.length }, (_, i) => event.results[i]?.[0]?.transcript ?? '');
    const text = joinSegments(segments);
    if (!text) return;
    heard = text;
    handlers.onInterim?.(text);
    if (grace) return;
    clearTimeout(silence);
    silence = setTimeout(() => wrapUp('silence'), SILENCE_MS);
  };
  recognition.onerror = (event) => {
    log(`error ${event.error}`);
    // iOS reports "no-speech" or "aborted" at the end of a session that
    // did hear something; the words still count.
    finish(event.error);
  };
  recognition.onend = () => {
    log('end');
    finish(userAborted ? 'aborted' : 'no-speech');
  };

  const begin = () => {
    if (settled) return;
    started = true;
    try {
      recognition.start();
    } catch (err) {
      log(`start threw ${err instanceof Error ? err.name : ''}`.trim());
      finish('unknown');
      return;
    }
    if (settled) return;
    timer = setTimeout(() => {
      if (settled) return;
      log('timeout');
      // Report first: the abort below fires its own "aborted" event,
      // which must not pass for a cancel the user tapped.
      finish('no-speech');
      try {
        recognition.abort();
      } catch {
        // Already dead — the point is to stop waiting on it.
      }
    }, SESSION_TIMEOUT_MS);
  };
  const needsReset = isIosDevice() && webSessions > 0;
  webSessions++;
  if (needsReset) {
    void resetCapture(log).then(begin);
  } else {
    begin();
    // start() threw: already reported, nothing to hand back.
    if (settled && !heard) return null;
  }

  return {
    // Done: ends listening and delivers what was heard, if anything.
    stop: () => {
      userStopped = true;
      wrapUp('stop');
    },
    // For the user bailing out mid-recording: abort() cuts the mic
    // immediately and discards whatever's been captured so far.
    abort: () => {
      userAborted = true;
      log('cancelled');
      // Still in resetCapture(): nothing started, so nothing will end it.
      if (!started) finish('aborted');
      else recognition.abort();
    },
  };
}
