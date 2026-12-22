// Builds dist/voxarbor.user.js: the userscript header (src/meta.ts) above one strict-mode closure with
// everything src/main.ts pulls in. Names and formatting are kept, comments are left out to make the served file
// smaller: the commented source is src/ in this repository.
import { Buffer } from 'node:buffer';
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';
import ts from 'typescript';

const root = dirname(fileURLToPath(import.meta.url));
const shared = { bundle: true, charset: 'utf8', target: 'es2020', logLevel: 'warning', absWorkingDir: root };

const parse = (code) => ts.createSourceFile('bundle.js', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const printer = ts.createPrinter({ removeComments: true });

/** The code without its comments, the rest as it is. The parser says where they are, so nothing in a string, a
 *  template or a regex is taken for one; the build fails should the two ever parse to different programs. */
function uncommented(code) {
  const source = parse(code);
  const found = new Map(); // start -> end
  const visit = (node) => {
    if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode) return;
    for (const c of [...(ts.getLeadingCommentRanges(code, node.pos) ?? []), ...(ts.getTrailingCommentRanges(code, node.end) ?? [])]) {
      found.set(c.pos, c.end);
    }
    node.getChildren(source).forEach(visit);
  };
  visit(source);
  let out = '';
  let from = 0;
  for (const [pos, end] of [...found].sort((a, b) => a[0] - b[0])) {
    const before = code.slice(from, pos).replace(/[ \t]+$/, '');
    const alone = (out + before === '' || (out + before).endsWith('\n')) && code[end] === '\n';
    out += before + (alone || code[end] === '\n' ? '' : ' ');
    from = alone ? end + 1 : end;
  }
  out += code.slice(from);
  if (printer.printFile(parse(out)) !== printer.printFile(source)) throw new Error('removing the comments changed the code');
  return out;
}

const meta = await build({ ...shared, entryPoints: ['src/meta.ts'], format: 'esm', write: false });
const { header } = await import('data:text/javascript;base64,' + Buffer.from(meta.outputFiles[0].text).toString('base64'));

const out = join(root, 'dist', 'voxarbor.user.js');
const bundle = await build({
  ...shared,
  entryPoints: ['src/main.ts'],
  format: 'iife',
  minifySyntax: true,
  legalComments: 'none',
  write: false,
});
mkdirSync(dirname(out), { recursive: true }); // a fresh clone has no dist/
writeFileSync(out, header + '\n' + uncommented(bundle.outputFiles[0].text), { flush: true });
console.log(`built dist/voxarbor.user.js (${statSync(out).size} bytes)`);
