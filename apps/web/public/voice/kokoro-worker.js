// Runs the Kokoro voice model off the main thread (ADR-0049). Generating
// speech keeps a CPU core busy for seconds; on the page's own thread that
// would freeze the avatar, the countdown and every click.
//
// A plain static module on purpose: it is not bundled, so the speech
// libraries never become part of the app's build. The version is pinned.
const KOKORO_URL = 'https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/dist/kokoro.web.js';
const MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';

let modelPromise;

// Download progress arrives per file. Only the model weights matter: they are
// almost all of the bytes, so reporting the small files would make the bar
// jump to 100% and back.
function reportProgress(event) {
  if (event.status === 'progress' && event.file.endsWith('.onnx')) {
    self.postMessage({ type: 'progress', loaded: event.loaded, total: event.total });
  }
}

function loadModel() {
  modelPromise ??= import(KOKORO_URL)
    .then(({ KokoroTTS }) =>
      // q8 on WASM: the smallest download that runs in every modern browser.
      KokoroTTS.from_pretrained(MODEL_ID, {
        dtype: 'q8',
        device: 'wasm',
        progress_callback: reportProgress,
      }),
    )
    .catch((error) => {
      // Forget the failure so a later attempt can retry the download.
      modelPromise = undefined;
      throw error;
    });
  return modelPromise;
}

async function handle(message) {
  try {
    const model = await loadModel();
    if (message.type === 'load') {
      self.postMessage({ type: 'ready' });
      return;
    }
    const { audio, sampling_rate: sampleRate } = await model.generate(message.text, { voice: message.voice });
    // Transfer the buffer instead of copying it.
    self.postMessage({ type: 'audio', id: message.id, samples: audio, sampleRate }, [audio.buffer]);
  } catch (error) {
    self.postMessage({
      type: 'error',
      id: message.id,
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

// One at a time: the model cannot run two generations at once.
let queue = Promise.resolve();
self.onmessage = (event) => {
  queue = queue.then(() => handle(event.data));
};
