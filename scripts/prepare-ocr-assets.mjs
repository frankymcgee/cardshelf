import { mkdir, copyFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';

// Ship recognition code and trained data with CardShelf. Photos, worker scripts
// and language data never need a third-party CDN at scan time.
const output = resolve('public/ocr/v1');
await Promise.all(['core', 'lang'].map(path => mkdir(resolve(output, path), { recursive: true })));
await copyFile(resolve('node_modules/tesseract.js/dist/worker.min.js'), resolve(output, 'worker.min.js'));
for (const filename of await readdir(resolve('node_modules/tesseract.js-core'))) {
  if (/\.wasm(?:\.js)?$/.test(filename)) await copyFile(resolve('node_modules/tesseract.js-core', filename), resolve(output, 'core', filename));
}
for (const language of ['eng', 'jpn']) {
  await copyFile(resolve(`node_modules/@tesseract.js-data/${language}/4.0.0_best_int/${language}.traineddata.gz`), resolve(output, 'lang', `${language}.traineddata.gz`));
}
await Promise.all([
  ['tesseract.js/LICENSE.md', 'TESSERACT_LICENSE.txt'],
  ['tesseract.js/dist/worker.min.js.LICENSE.txt', 'worker.min.js.LICENSE.txt'],
  ['tesseract.js-core/LICENSE', 'TESSERACT_CORE_LICENSE.txt']
].map(([source, filename]) => copyFile(resolve('node_modules', source), resolve(output, filename))));
console.log('Prepared self-hosted English and Japanese scan recognition assets.');
