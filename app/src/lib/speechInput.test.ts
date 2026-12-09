import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A stand-in for the browser's SpeechRecognition. `script` decides what
// each start() does; `instances` counts constructions, which is how the
// tests see whether a session reused the shared instance or got a fresh one.
type Script = (r: FakeRecognition) => void;
let script: Script = () => {};
const instances: FakeRecognition[] = [];

class FakeRecognition {
  lang = '';
  continuous = false;
  interimResults = false;
  maxAlternatives = 1;
  onresult: ((event: { results: { 0: { transcript: string } }[] }) => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  onspeechstart: (() => void) | null = null;
  aborted = 0;
  constructor() {
    instances.push(this);
  }
  start() {
    script(this);
  }
  stop() {}
  abort() {
    this.aborted++;
    this.onerror?.({ error: 'aborted' });
    this.onend?.();
  }
  say(text: string) {
    this.onresult?.({ results: [{ 0: { transcript: text } }] });
    this.onend?.();
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  instances.length = 0;
  vi.stubGlobal('window', { SpeechRecognition: FakeRecognition });
  vi.stubGlobal('navigator', { language: 'pt-BR', languages: ['pt-BR'] });
  vi.resetModules();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function load() {
  return import('./speechInput');
}

function handlers() {
  return { onResult: vi.fn(), onError: vi.fn(), onEnd: vi.fn() };
}

describe('web speech sessions', () => {
  it('starts a fresh instance for every session, even after a success (docs/16 D337)', async () => {
    const { startSpeechInput } = await load();
    script = (r) => r.say('30 reais em mercado');
    const first = handlers();
    startSpeechInput(first);
    expect(first.onResult).toHaveBeenCalledWith('30 reais em mercado');
    expect(first.onEnd).toHaveBeenCalledTimes(1);
    const second = handlers();
    startSpeechInput(second);
    expect(instances).toHaveLength(2);
    expect(second.onResult).toHaveBeenCalledWith('30 reais em mercado');
  });

  it('starts fresh after a cancel, and the cancel stays quiet', async () => {
    const { startSpeechInput } = await load();
    script = () => {};
    const h = handlers();
    startSpeechInput(h)!.abort();
    expect(h.onError).toHaveBeenCalledWith('aborted');
    expect(h.onEnd).toHaveBeenCalledTimes(1);
    script = (r) => r.say('again');
    const next = handlers();
    startSpeechInput(next);
    expect(instances).toHaveLength(2);
    expect(next.onResult).toHaveBeenCalledWith('again');
  });

  it('aborts a session still running when a new one starts', async () => {
    const { startSpeechInput } = await load();
    script = () => {};
    const old = handlers();
    startSpeechInput(old);
    startSpeechInput(handlers());
    expect(instances[0].aborted).toBe(1);
    // The old session's own handlers hear about it; the caller ignores them.
    expect(old.onEnd).toHaveBeenCalledTimes(1);
  });

  it('reports "no-speech" for a session that heard nothing', async () => {
    const { startSpeechInput } = await load();
    script = (r) => r.onend?.();
    const silent = handlers();
    startSpeechInput(silent);
    expect(silent.onError).toHaveBeenCalledWith('no-speech');
    expect(silent.onEnd).toHaveBeenCalledTimes(1);
  });

  it('gives up on an instance that never answers (the iPhone freeze)', async () => {
    const { startSpeechInput } = await load();
    script = () => {}; // started, then silence: no result, no error, no end
    const stuck = handlers();
    startSpeechInput(stuck);
    expect(stuck.onEnd).not.toHaveBeenCalled();
    vi.advanceTimersByTime(15_000);
    expect(stuck.onError).toHaveBeenCalledWith('no-speech');
    expect(stuck.onEnd).toHaveBeenCalledTimes(1);
    expect(instances[0].aborted).toBe(1);
  });

  it('ignores late events after a session settled', async () => {
    const { startSpeechInput } = await load();
    script = (r) => r.onerror?.({ error: 'network' });
    const h = handlers();
    startSpeechInput(h);
    instances[0].onend?.(); // the browser's own end event, after the error
    instances[0].onresult?.({ results: [{ 0: { transcript: 'late' } }] });
    expect(h.onError).toHaveBeenCalledTimes(1);
    expect(h.onEnd).toHaveBeenCalledTimes(1);
    expect(h.onResult).not.toHaveBeenCalled();
  });

  it('reports a start that throws instead of leaving the tap dead', async () => {
    const { startSpeechInput } = await load();
    script = () => {
      throw new Error('InvalidStateError');
    };
    const h = handlers();
    expect(startSpeechInput(h)).toBeNull();
    expect(h.onError).toHaveBeenCalledWith('unknown');
    expect(h.onEnd).toHaveBeenCalledTimes(1);
  });

  it('listens in the current voice language, per session', async () => {
    const { startSpeechInput } = await load();
    script = (r) => r.say('x');
    startSpeechInput(handlers());
    vi.stubGlobal('localStorage', { getItem: () => 'es' });
    startSpeechInput(handlers());
    expect(instances.map((r) => r.lang)).toEqual(['pt-BR', 'es-MX']);
  });

  it('keeps listening through a short pause, then finishes after 2s of silence', async () => {
    const { startSpeechInput } = await load();
    script = () => {};
    const h = { ...handlers(), onInterim: vi.fn() };
    startSpeechInput(h);
    const r = instances[0];
    expect(r.continuous).toBe(true);
    const results = (...parts: string[]) => ({ results: parts.map((t) => ({ 0: { transcript: t }, isFinal: true })) });
    r.onresult?.(results('200'));
    vi.advanceTimersByTime(1_500);
    expect(h.onResult).not.toHaveBeenCalled();
    r.onresult?.(results('200', '15.23 in groceries'));
    expect(h.onInterim).toHaveBeenLastCalledWith('200 15.23 in groceries');
    vi.advanceTimersByTime(2_000);
    r.onend?.();
    expect(h.onResult).toHaveBeenCalledWith('200 15.23 in groceries');
    expect(h.onError).not.toHaveBeenCalled();
  });

  it('goes with what was heard when the recognizer never ends after stop', async () => {
    const { startSpeechInput } = await load();
    script = () => {};
    const h = handlers();
    const session = startSpeechInput(h)!;
    instances[0].onresult?.({ results: [{ 0: { transcript: '215.23 in groceries' } }] });
    session.stop();
    vi.advanceTimersByTime(1_500);
    expect(h.onResult).toHaveBeenCalledWith('215.23 in groceries');
    expect(instances[0].aborted).toBe(1);
  });

  it('delivers what was heard at the time limit instead of "no-speech"', async () => {
    const { startSpeechInput } = await load();
    script = () => {};
    const h = handlers();
    startSpeechInput(h);
    for (let t = 0; t < 15; t++) {
      instances[0].onresult?.({ results: [{ 0: { transcript: `word ${t}` } }] });
      vi.advanceTimersByTime(1_000);
    }
    expect(h.onResult).toHaveBeenCalledWith('word 14');
    expect(h.onError).not.toHaveBeenCalled();
  });

  it('a cancel discards what was heard', async () => {
    const { startSpeechInput } = await load();
    script = () => {};
    const h = handlers();
    const session = startSpeechInput(h)!;
    instances[0].onresult?.({ results: [{ 0: { transcript: 'oops' } }] });
    session.abort();
    expect(h.onResult).not.toHaveBeenCalled();
    expect(h.onError).toHaveBeenCalledWith('aborted');
  });

  it('a Stop before anything was heard ends quietly', async () => {
    const { startSpeechInput } = await load();
    script = () => {};
    const h = handlers();
    const session = startSpeechInput(h)!;
    session.stop();
    instances[0].onend?.();
    expect(h.onError).toHaveBeenCalledWith('aborted');
    expect(h.onEnd).toHaveBeenCalledTimes(1);
  });

  it('a Stop after speaking still delivers what was heard', async () => {
    const { startSpeechInput } = await load();
    script = () => {};
    const h = handlers();
    const session = startSpeechInput(h)!;
    session.stop();
    instances[0].say('12 dollars lunch');
    expect(h.onResult).toHaveBeenCalledWith('12 dollars lunch');
    expect(h.onError).not.toHaveBeenCalled();
  });
});

describe('joinSegments', () => {
  it('appends separate segments', async () => {
    const { joinSegments } = await load();
    expect(joinSegments(['two hundred', 'fifteen'])).toBe('two hundred fifteen');
  });
  it('replaces when a segment repeats everything so far (iOS)', async () => {
    const { joinSegments } = await load();
    expect(joinSegments(['200', '200 15.23 in groceries'])).toBe('200 15.23 in groceries');
  });
  it('skips a segment already at the end', async () => {
    const { joinSegments } = await load();
    expect(joinSegments(['215.23 in groceries', 'in groceries'])).toBe('215.23 in groceries');
  });
});

describe('iPhone PWA (WebKit) workarounds, docs/16 D340', () => {
  let stopped = 0;
  beforeEach(() => {
    stopped = 0;
    vi.stubGlobal('navigator', {
      language: 'en-US',
      languages: ['en-US'],
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15',
      maxTouchPoints: 5,
      mediaDevices: {
        getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: () => stopped++ }] })),
      },
    });
  });

  it('opens and closes the mic before every try after the first', async () => {
    const { startSpeechInput } = await load();
    script = (r) => r.say('first');
    startSpeechInput(handlers());
    expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();
    script = (r) => r.say('second');
    const h = handlers();
    startSpeechInput(h);
    expect(instances).toHaveLength(2);
    await vi.waitFor(() => expect(h.onResult).toHaveBeenCalledWith('second'));
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledWith({ audio: true });
    expect(stopped).toBe(1);
  });

  it('a cancel during the reset ends the try without starting it', async () => {
    const { startSpeechInput } = await load();
    script = (r) => r.say('first');
    startSpeechInput(handlers());
    const startSpy = vi.fn();
    script = startSpy;
    const h = handlers();
    startSpeechInput(h)!.abort();
    expect(h.onError).toHaveBeenCalledWith('aborted');
    expect(h.onEnd).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(startSpy).not.toHaveBeenCalled();
  });

  it('reports "no-audio" for a try that never detected sound', async () => {
    const { startSpeechInput } = await load();
    script = () => {};
    const h = handlers();
    startSpeechInput(h);
    vi.advanceTimersByTime(15_000);
    expect(h.onError).toHaveBeenCalledWith('no-audio');
  });

  it('still reports "no-speech" when speech was detected but no words came', async () => {
    const { startSpeechInput } = await load();
    script = (r) => {
      r.onspeechstart?.();
      r.onend?.();
    };
    const h = handlers();
    startSpeechInput(h);
    expect(h.onError).toHaveBeenCalledWith('no-speech');
  });
});

describe('classic voice (test switch, docs/16 D341)', () => {
  beforeEach(() => {
    const store = new Map<string, string>([['flowtab:voice-classic', '1']]);
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    });
  });

  it('reuses one recognizer, not continuous, stopping at the first result', async () => {
    const { startSpeechInput } = await load();
    script = (r) => r.say('first');
    const a = handlers();
    startSpeechInput(a);
    script = (r) => r.say('second');
    const b = handlers();
    startSpeechInput(b);
    expect(instances).toHaveLength(1);
    expect(instances[0]!.continuous).toBe(false);
    expect(instances[0]!.interimResults).toBe(false);
    expect(a.onResult).toHaveBeenCalledWith('first');
    expect(b.onResult).toHaveBeenCalledWith('second');
    expect(b.onEnd).toHaveBeenCalledTimes(1);
  });

  it('keeps the recognizer after a try that heard nothing', async () => {
    const { startSpeechInput } = await load();
    script = () => {};
    const a = handlers();
    startSpeechInput(a);
    vi.advanceTimersByTime(15_000);
    expect(a.onError).toHaveBeenCalledWith('no-speech');
    script = (r) => r.say('again');
    const b = handlers();
    startSpeechInput(b);
    expect(instances).toHaveLength(1);
    expect(b.onResult).toHaveBeenCalledWith('again');
  });

  it('takes a fresh recognizer when the reused one is still busy', async () => {
    const { startSpeechInput } = await load();
    script = () => {};
    startSpeechInput(handlers());
    script = (r) => {
      if (r === instances[0]) throw new Error('InvalidStateError');
      r.say('fresh');
    };
    const h = handlers();
    startSpeechInput(h);
    expect(instances).toHaveLength(2);
    expect(h.onResult).toHaveBeenCalledWith('fresh');
  });

  it('is off unless switched on', async () => {
    const { isClassicVoice, setClassicVoice } = await load();
    expect(isClassicVoice()).toBe(true);
    setClassicVoice(false);
    expect(isClassicVoice()).toBe(false);
  });
});
