import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { startVoiceLog } from '../lib/voiceLog';

// docs/16 D342 — a sound-level bar fed by getUserMedia, the browser's plain
// mic access, not speech recognition. Tried right after WebKit's voice goes
// deaf, it tells whether the page itself can still hear the mic (then voice
// could be recognized in the page instead) or whether the phone's web mic
// is stuck as a whole. The outcome goes to the voice log: the loudest level
// reached and whether the track was ever muted, never the audio.
const TEST_MS = 20_000;

export function MicTest() {
  const { t } = useTranslation();
  const [running, setRunning] = useState(false);
  const [level, setLevel] = useState(0);
  const [error, setError] = useState('');
  const stopRef = useRef<(() => void) | null>(null);

  useEffect(() => () => stopRef.current?.(), []);

  async function start() {
    setError('');
    setLevel(0);
    const log = startVoiceLog('web', 'mic-test');
    // Created inside the tap, so iOS lets it run.
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx || !navigator.mediaDevices?.getUserMedia) {
      log('unsupported');
      setError(t('about.micTestFailed', { error: 'unsupported' }));
      return;
    }
    const ctx = new Ctx();
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      const name = err instanceof Error ? err.name : 'error';
      log(`open failed (${name})`);
      setError(t('about.micTestFailed', { error: name }));
      void ctx.close();
      return;
    }
    const track = stream.getAudioTracks()[0];
    log(`mic open${track?.muted ? ' (muted)' : ''} ctx ${ctx.state}`);
    if (track) {
      track.onmute = () => log('track muted');
      track.onunmute = () => log('track unmuted');
      track.onended = () => log('track ended');
    }
    if (ctx.state === 'suspended') await ctx.resume().catch(() => {});

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    let peak = 0;
    let frame = 0;
    let stopped = false;
    const tick = () => {
      if (stopped) return;
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (const s of samples) sum += s * s;
      // RMS, scaled so ordinary speech fills most of the bar.
      const value = Math.min(1, Math.sqrt(sum / samples.length) * 6);
      peak = Math.max(peak, value);
      setLevel(value);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    const timer = setTimeout(() => stop(), TEST_MS);

    function stop() {
      if (stopped) return;
      stopped = true;
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      stream.getTracks().forEach((tr) => tr.stop());
      void ctx.close();
      log(`peak ${peak.toFixed(2)}`);
      stopRef.current = null;
      setRunning(false);
      setLevel(0);
    }
    stopRef.current = stop;
    setRunning(true);
  }

  return (
    <>
      <p className="about-text">{t('about.micTestIntro')}</p>
      {running && (
        <div className="mic-meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level * 100)}>
          <div className="mic-meter-fill" style={{ width: `${Math.round(level * 100)}%` }} />
        </div>
      )}
      {error && <p className="about-text">{error}</p>}
      <div className="chip-row voice-log-actions">
        <button type="button" className={running ? 'chip picked' : 'chip'} onClick={() => (running ? stopRef.current?.() : void start())}>
          {running ? t('about.micTestStop') : t('about.micTest')}
        </button>
      </div>
    </>
  );
}
