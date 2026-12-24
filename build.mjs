// Builds the GitHub Pages site (docs/) from the app page (src/index.html).
// Run:  node build.mjs
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const src = p => join(root, 'src', p), web = p => join(root, 'web', p), out = p => join(root, 'docs', p);
mkdirSync(join(root, 'docs'), { recursive: true });

let html = readFileSync(src('index.html'), 'utf8');
const V = Date.now().toString(36);
const must = (from, to, label) => {
  if (!html.includes(from)) throw new Error('Build step not found: ' + label);
  html = html.split(from).join(to);
};

// 1. load the Supabase connector before any page script
must('<meta charset="utf-8">',
  `<meta charset="utf-8"><script src="config.js?v=${V}"></script><script src="supabase.js?v=${V}"></script><script src="shim.js?v=${V}"></script>`,
  'head scripts');
// 2. HR "Staff logins" card
html = html.replace(/<\/body>(?![\s\S]*<\/body>)/, `<script src="staff-logins.js?v=${V}"></script><script src="doc-intake.js?v=${V}"></script><script src="hr-desk.js?v=${V}"></script><script src="vacancies.js?v=${V}"></script></body>`);
// 3. uploaded files are served by the file helper (sw.js) next to the page
must('/_blob/', '_blob/', 'file links');
// 4. wording that only made sense inside Claude
must('Only you and managers (Editor access) can see this tab; employees (Contributor access) cannot.',
  'Only management can see this tab.', 'workers note');
must('Only managers (Editor access) can post.', 'Only managers can post.', 'post note');
must('Give each person with Editor access a level.', 'Give each manager login a level.', 'levels note');
must('Managers appear in this list after they open Ground Up HR with Editor access.',
  'Managers appear here once HR creates their login in Staff logins above.', 'levels list note');
// 5. Arabic for the new screens
const ar = JSON.parse(readFileSync(web('ar.json'), 'utf8'));
const add = Object.entries(ar).map(([k, v]) => JSON.stringify(k) + ':' + JSON.stringify(v)).join(',') + ',';
must('const D={', 'const D={' + add, 'Arabic dictionary');

writeFileSync(out('index.html'), html);
for (const f of ['shim.js', 'sw.js', 'staff-logins.js', 'doc-intake.js', 'hr-desk.js', 'vacancies.js']) copyFileSync(web(f), out(f));
// public careers page (no login)
writeFileSync(out('careers.html'), readFileSync(src('careers.html'), 'utf8').replaceAll('__V__', String(V)));
copyFileSync(src('logo.png'), out('logo.png'));
copyFileSync(join(root, 'vendor', 'supabase.js'), out('supabase.js'));
if (!existsSync(out('config.js'))) copyFileSync(web('config.example.js'), out('config.js'));
writeFileSync(out('.nojekyll'), '');
console.log('Built docs/ (' + Math.round(html.length / 1024) + ' KB page)');
