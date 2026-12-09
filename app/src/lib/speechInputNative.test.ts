import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The Android path (startNativeSpeech) against a stand-in plugin. `start`
// is replaced per test; `stop` never resolves, like the real plugin's.
const plugin = {
  checkPermissions: vi.fn(async () => ({ speechRecognition: 'granted' })),
  requestPermissions: vi.fn(async () => ({ speechRecognition: 'granted' })),
  start: vi.fn(),
  stop: vi.fn(() => new Promise<void>(() => {})),
};
vi.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: () => 'android' } }));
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
  plugin.start.mockReset();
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
