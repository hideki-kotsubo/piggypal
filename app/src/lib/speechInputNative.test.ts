import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The Android path (startNativeSpeech) against a stand-in plugin. `start`
// is replaced per test; `stop` never resolves, like the real plugin's.
const plugin = {
  checkPermissions: vi.fn(async () => ({ speechRecognition: 'granted' })),
  requestPermissions: vi.fn(async () => ({ speechRecognition: 'granted' })),
  start: vi.fn(),
  stop: vi.fn(() => new Promise<void>(() => {})),
};
// The iOS app's own plugin (FlowtabSpeech.swift): same calls, plus
// listeners for "partialResults" and "audioStart".
type Listener = (data: { text: string }) => void;
const iosListeners = new Map<string, Listener>();
const iosPlugin = {
  checkPermissions: vi.fn(async () => ({ speechRecognition: 'granted' })),
  requestPermissions: vi.fn(async () => ({ speechRecognition: 'granted' })),
  start: vi.fn(),
  stop: vi.fn(async () => {}),
  abort: vi.fn(async () => {}),
  addListener: vi.fn(async (event: string, fn: Listener) => {
    iosListeners.set(event, fn);
    return { remove: async () => void iosListeners.delete(event) };
  }),
};
let platform = 'android';
vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => platform, isPluginAvailable: (name: string) => platform === 'ios' && name === 'FlowtabSpeech' },
  registerPlugin: () => iosPlugin,
}));
vi.mock('@capacitor-community/speech-recognition', () => ({ SpeechRecognition: plugin }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', {});
  vi.stubGlobal('navigator', { language: 'en-US', languages: ['en-US'] });
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  });
  platform = 'android';
  plugin.start.mockReset();
  iosPlugin.start.mockReset();
  iosPlugin.stop.mockClear();
  iosPlugin.abort.mockClear();
  iosListeners.clear();
  plugin.stop.mockClear();
  plugin.checkPermissions.mockClear();
  plugin.requestPermissions.mockClear();
  vi.resetModules();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function handlers() {
  return { onResult: vi.fn(), onError: vi.fn(), onEnd: vi.fn() };
}

describe('native (Android) speech sessions', () => {
  it('delivers a result, then ends', async () => {
    plugin.start.mockResolvedValue({ matches: ['20 taxi'] });
    const { startSpeechInput } = await import('./speechInput');
    const h = handlers();
    startSpeechInput(h);
    await vi.waitFor(() => expect(h.onEnd).toHaveBeenCalledTimes(1));
    expect(h.onResult).toHaveBeenCalledWith('20 taxi');
    expect(h.onError).not.toHaveBeenCalled();
  });

  it('gives up on a recognizer that never answers, so the next tap works', async () => {
    plugin.start.mockReturnValueOnce(new Promise(() => {}));
    const { startSpeechInput } = await import('./speechInput');
    const stuck = handlers();
    startSpeechInput(stuck);
    await vi.waitFor(() => expect(plugin.start).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(15_000);
    expect(stuck.onError).toHaveBeenCalledWith('no-speech');
    expect(stuck.onEnd).toHaveBeenCalledTimes(1);
    expect(plugin.stop).toHaveBeenCalled();

    plugin.start.mockResolvedValueOnce({ matches: ['again'] });
    const next = handlers();
    startSpeechInput(next);
    await vi.waitFor(() => expect(next.onResult).toHaveBeenCalledWith('again'));
  });

  it('a cancel ends at once and a late result is ignored', async () => {
    let answer: (v: { matches: string[] }) => void = () => {};
    plugin.start.mockReturnValueOnce(new Promise((r) => (answer = r)));
    const { startSpeechInput } = await import('./speechInput');
    const h = handlers();
    const session = startSpeechInput(h)!;
    await vi.waitFor(() => expect(plugin.start).toHaveBeenCalled());
    session.abort();
    expect(h.onEnd).toHaveBeenCalledTimes(1);
    answer({ matches: ['late'] });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.onResult).not.toHaveBeenCalled();
    expect(h.onEnd).toHaveBeenCalledTimes(1);
  });

  it('logs the permission steps and the plugin error text', async () => {
    plugin.checkPermissions.mockResolvedValueOnce({ speechRecognition: 'prompt' });
    plugin.start.mockRejectedValueOnce(new Error('RecognitionService busy'));
    const { startSpeechInput } = await import('./speechInput');
    const { readVoiceLog } = await import('./voiceLog');
    const h = handlers();
    startSpeechInput(h);
    await vi.waitFor(() => expect(h.onEnd).toHaveBeenCalled());
    expect(h.onError).toHaveBeenCalledWith('unknown');
    const events = readVoiceLog()[0].events.map((e) => e.replace(/ \d+\.\ds$/, ''));
    expect(events).toEqual(['permission prompt', 'permission granted', 'error unknown (RecognitionService busy)']);
  });

  it('reports a refused permission', async () => {
    plugin.checkPermissions.mockResolvedValueOnce({ speechRecognition: 'prompt' });
    plugin.requestPermissions.mockResolvedValueOnce({ speechRecognition: 'denied' });
    const { startSpeechInput } = await import('./speechInput');
    const h = handlers();
    startSpeechInput(h);
    await vi.waitFor(() => expect(h.onError).toHaveBeenCalledWith('not-allowed'));
    expect(plugin.start).not.toHaveBeenCalled();
  });
});

describe('iOS app speech sessions (FlowtabSpeech plugin, docs/16 D339)', () => {
  beforeEach(() => {
    platform = 'ios';
  });

  it('shows words as they come and finishes after 2s of silence', async () => {
    let answer: (v: { matches: string[] }) => void = () => {};
    iosPlugin.start.mockReturnValueOnce(new Promise((r) => (answer = r)));
    iosPlugin.stop.mockImplementationOnce(async () => answer({ matches: ['215.23 in groceries'] }));
    const { startSpeechInput } = await import('./speechInput');
    const h = { ...handlers(), onInterim: vi.fn() };
    startSpeechInput(h);
    await vi.waitFor(() => expect(iosPlugin.start).toHaveBeenCalledWith({ language: 'en-US' }));
    iosListeners.get('partialResults')!({ text: '200' });
    await vi.advanceTimersByTimeAsync(1_500);
    iosListeners.get('partialResults')!({ text: '215.23 in groceries' });
    expect(h.onInterim).toHaveBeenLastCalledWith('215.23 in groceries');
    expect(iosPlugin.stop).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(iosPlugin.stop).toHaveBeenCalled();
    await vi.waitFor(() => expect(h.onResult).toHaveBeenCalledWith('215.23 in groceries'));
    expect(h.onEnd).toHaveBeenCalledTimes(1);
  });

  it('a second try works like the first (the WebKit bug this replaces)', async () => {
    const { startSpeechInput } = await import('./speechInput');
    for (const said of ['first', 'second', 'third']) {
      iosPlugin.start.mockResolvedValueOnce({ matches: [said] });
      const h = handlers();
      startSpeechInput(h);
      await vi.waitFor(() => expect(h.onResult).toHaveBeenCalledWith(said));
    }
  });

  it('a cancel ends at once, discards the words and aborts the plugin', async () => {
    iosPlugin.start.mockReturnValueOnce(new Promise(() => {}));
    const { startSpeechInput } = await import('./speechInput');
    const h = handlers();
    const session = startSpeechInput(h)!;
    await vi.waitFor(() => expect(iosPlugin.start).toHaveBeenCalled());
    iosListeners.get('partialResults')!({ text: 'oops' });
    session.abort();
    expect(iosPlugin.abort).toHaveBeenCalled();
    expect(h.onResult).not.toHaveBeenCalled();
    expect(h.onEnd).toHaveBeenCalledTimes(1);
  });

  it('maps the plugin\u2019s error codes, and a silent try ends as no-speech at 15s', async () => {
    iosPlugin.start.mockRejectedValueOnce(Object.assign(new Error('nope'), { code: 'language-not-supported' }));
    const { startSpeechInput } = await import('./speechInput');
    const h = handlers();
    startSpeechInput(h);
    await vi.waitFor(() => expect(h.onError).toHaveBeenCalledWith('language-not-supported'));

    iosPlugin.start.mockReturnValueOnce(new Promise(() => {}));
    const silent = handlers();
    startSpeechInput(silent);
    await vi.waitFor(() => expect(iosPlugin.start).toHaveBeenCalledTimes(2));
    await vi.advanceTimersByTimeAsync(15_000);
    expect(silent.onError).toHaveBeenCalledWith('no-speech');
    expect(iosPlugin.abort).toHaveBeenCalled();
  });
});
