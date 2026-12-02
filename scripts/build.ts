/** Bundles the web app with esbuild and compiles Tailwind CSS. */
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { compile } from 'tailwindcss';

const require = createRequire(import.meta.url);
const out = 'web/dist';
fs.rmSync(out, { recursive: true, force: true });
fs.cpSync('web/public', out, { recursive: true });
fs.copyFileSync('web/index.html', `${out}/index.html`);

await esbuild.build({
  entryPoints: ['web/src/main.tsx'], bundle: true, minify: true, outfile: `${out}/app.js`, jsx: 'automatic', target: 'es2022',
  define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'warning',
});

const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true })
  .flatMap((e) => e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]);
const candidates = new Set(files('web/src').filter((f) => f.endsWith('.tsx')).flatMap((f) => fs.readFileSync(f, 'utf8').split(/[\s"'`{}<>;]+/)));
const compiler = await compile(fs.readFileSync('web/src/styles.css', 'utf8'), {
  base: path.resolve('web/src'),
  loadStylesheet: async (id, base) => {
    const file = id === 'tailwindcss' ? require.resolve('tailwindcss/index.css') : path.resolve(base, id);
    return { path: file, base: path.dirname(file), content: fs.readFileSync(file, 'utf8') };
  },
});
fs.writeFileSync(`${out}/app.css`, compiler.build([...candidates]));
console.log('Built web/dist');
