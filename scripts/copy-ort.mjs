import fs from 'node:fs';
import path from 'node:path';

const srcDir = path.resolve('node_modules/@huggingface/transformers/dist');
const dstDir = path.resolve('public/ort');

fs.mkdirSync(dstDir, { recursive: true });
if (fs.existsSync(srcDir)) {
  const files = fs
    .readdirSync(srcDir)
    .filter((f) => /^ort-wasm.*\.(mjs|wasm)$/.test(f));
  for (const file of files) {
    fs.copyFileSync(path.join(srcDir, file), path.join(dstDir, file));
  }
}
