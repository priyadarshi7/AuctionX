// The voice detector loads its audio worklet, model and WebAssembly runtime by
// URL (ADR-0054). Copying them from node_modules into public/ serves them from
// our own origin and keeps them in step with the installed versions. Runs
// before `dev` and `build`; the copies are not committed.
import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const folderOf = (request) => path.dirname(require.resolve(request));

const files = {
  '@ricky0123/vad-web': ['vad.worklet.bundle.min.js', 'silero_vad_legacy.onnx'],
  'onnxruntime-web/wasm': ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'],
};

const target = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'vad');
mkdirSync(target, { recursive: true });
for (const [request, names] of Object.entries(files)) {
  for (const name of names) copyFileSync(path.join(folderOf(request), name), path.join(target, name));
}
console.log(`Copied voice detector files to ${path.relative(process.cwd(), target)}`);
