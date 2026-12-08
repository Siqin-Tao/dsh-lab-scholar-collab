import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { build } from 'esbuild'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const contents = file => readFile(resolve(root, file), 'utf8').then(value => value.replace(/\r\n/g, '\n'))
const [client, css] = await Promise.all([contents('templates/client.js'), contents('templates/workbench.css')])
const result = await build({
  absWorkingDir: root,
  entryPoints: ['templates/workbench.js'],
  outfile: 'lib/client-engine.js',
  bundle: true,
  format: 'iife',
  globalName: 'LabScholarCollabClient',
  target: 'es2022',
  write: false,
  legalComments: 'inline',
  minifyWhitespace: true,
  minifyIdentifiers: true,
})
const source = result.outputFiles.find(file => file.path.endsWith('.js'))?.text
if (!source) throw new Error('Client bundle produced no JavaScript')
const output = [
  '// Generated from templates/. Run node scripts/build-client.mjs after editing.',
  '(function () {',
  source,
  'const LAB_COLLAB_CSS = ' + JSON.stringify(css) + ';',
  client,
  '})();',
].join('\n')
await mkdir(resolve(root, 'lib'), { recursive: true })
await writeFile(resolve(root, 'lib/client.js'), output + '\n', 'utf8')
console.log('Built lib/client.js (' + Buffer.byteLength(output) + ' bytes)')
