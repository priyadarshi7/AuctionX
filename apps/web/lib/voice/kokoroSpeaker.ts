import { splitSentences, type Speaker, type SpeakOptions } from './speaker';

export const KOKORO_VOICES = [
  { id: 'bm_george', label: 'George (British, male)' },
  { id: 'bf_emma', label: 'Emma (British, female)' },
  { id: 'bm_fable', label: 'Fable (British, male)' },
  { id: 'af_heart', label: 'Heart (American, female)' },
] as const;

export type KokoroVoice = (typeof KOKORO_VOICES)[number]['id'];

type Clip = { samples: Float32Array<ArrayBuffer>; sampleRate: number };

type WorkerMessage =
  | { type: 'progress'; loaded: number; total: number }
  | { type: 'ready' }
  | ({ type: 'audio'; id: number } & Clip)
  | { type: 'error'; id?: number; message: string };

export interface KokoroSpeaker extends Speaker {
  // Downloads the model (about 92 MB the first time, cached afterwards).
  load(onProgress?: (fraction: number) => void): Promise<void>;
  setVoice(voice: KokoroVoice): void;
}

// Must be called from a click or key press: browsers only let a page start
// playing sound in response to one.
export function createKokoroSpeaker(initialVoice: KokoroVoice = 'bm_george'): KokoroSpeaker {
  const worker = new Worker('/voice/kokoro-worker.js', { type: 'module' });
  const audio = new AudioContext();
  const analyser = audio.createAnalyser();
  analyser.fftSize = 512;
  analyser.connect(audio.destination);

  let voice = initialVoice;
  let nextId = 0;
  let cancelCurrent: (() => void) | null = null;
  let loading: { resolve: () => void; reject: (error: Error) => void } | null = null;
  let reportProgress: ((fraction: number) => void) | undefined;
  const pending = new Map<number, { resolve: (clip: Clip) => void; reject: (error: Error) => void }>();

  function failEverything(error: Error) {
    loading?.reject(error);
    loading = null;
    pending.forEach((request) => request.reject(error));
    pending.clear();
  }

  worker.onmessage = ({ data }: MessageEvent<WorkerMessage>) => {
    if (data.type === 'progress') {
      if (data.total > 0) reportProgress?.(data.loaded / data.total);
    } else if (data.type === 'ready') {
      loading?.resolve();
      loading = null;
    } else if (data.type === 'audio') {
      pending.get(data.id)?.resolve(data);
      pending.delete(data.id);
    } else if (data.id === undefined) {
      loading?.reject(new Error(data.message));
      loading = null;
    } else {
      pending.get(data.id)?.reject(new Error(data.message));
      pending.delete(data.id);
    }
  };
  worker.onerror = () => failEverything(new Error('The voice worker could not start'));

  function load(onProgress?: (fraction: number) => void): Promise<void> {
    void audio.resume();
    reportProgress = onProgress;
    return new Promise((resolve, reject) => {
      loading = { resolve, reject };
      worker.postMessage({ type: 'load' });
    });
  }

  function generate(text: string): Promise<Clip> {
    const id = ++nextId;
    const clip = new Promise<Clip>((resolve, reject) => {
      pending.set(id, { resolve, reject });
      worker.postMessage({ type: 'generate', id, text, voice });
    });
    // A clip prepared ahead of time may never be awaited if the line is
    // stopped; this keeps its failure from surfacing as an unhandled error.
    clip.catch(() => {});
    return clip;
  }

  function stop() {
    cancelCurrent?.();
    cancelCurrent = null;
  }

  // Plays one clip and drives the mouth from how loud it actually is.
  function play(clip: Clip, onLevel: SpeakOptions['onLevel'], onSource: (source: AudioBufferSourceNode) => void) {
    return new Promise<void>((resolve) => {
      const buffer = audio.createBuffer(1, clip.samples.length, clip.sampleRate);
      buffer.copyToChannel(clip.samples, 0);
      const source = audio.createBufferSource();
      source.buffer = buffer;
      source.connect(analyser);

      const wave = new Float32Array(analyser.fftSize);
      let frame = 0;
      const animate = () => {
        analyser.getFloatTimeDomainData(wave);
        const loudness = Math.sqrt(wave.reduce((sum, v) => sum + v * v, 0) / wave.length);
        onLevel?.(Math.min(1, loudness * 6));
        frame = requestAnimationFrame(animate);
      };

      source.onended = () => {
        cancelAnimationFrame(frame);
        onLevel?.(0);
        source.disconnect();
        resolve();
      };
      onSource(source);
      source.start();
      frame = requestAnimationFrame(animate);
    });
  }

  async function speak(text: string, { onStart, onLevel }: SpeakOptions = {}): Promise<void> {
    stop();
    void audio.resume();
    const parts = splitSentences(text);
    if (parts.length === 0) return;

    let stopped = false;
    let playing: AudioBufferSourceNode | null = null;
    // Lets stop() end this line even while it is waiting on the worker.
    const interrupted = new Promise<null>((resolve) => {
      cancelCurrent = () => {
        stopped = true;
        playing?.stop();
        resolve(null);
      };
    });

    let upcoming = generate(parts[0]);
    for (let index = 0; index < parts.length; index++) {
      const clip = await Promise.race([upcoming, interrupted]);
      if (!clip || stopped) return;
      // Prepare the next sentence while this one plays.
      if (index + 1 < parts.length) upcoming = generate(parts[index + 1]);
      if (index === 0) onStart?.();
      await play(clip, onLevel, (source) => (playing = source));
      if (stopped) return;
    }
  }

  return {
    load,
    speak,
    stop,
    setVoice: (next) => {
      voice = next;
    },
    dispose: () => {
      stop();
      failEverything(new Error('The voice was closed'));
      worker.terminate();
      void audio.close();
    },
  };
}
