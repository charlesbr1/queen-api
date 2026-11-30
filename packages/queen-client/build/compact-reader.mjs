import {readFile} from 'node:fs/promises';
import path from 'node:path';
import ts from 'typescript';
import {compactShader, stripShaderComments} from '../src/head/stable-appearance/compact-shader.mjs';
import {packSpeechBasis} from './pack-speech-basis.mjs';

// These fragments compose programs without matching or replacing source text.
const staticFragments = new Set([
  'body-compositor.mjs', 'neck-turn.mjs', 'observed-head-photo-shader.mjs',
  'StablePortraitRenderer.mjs', 'photo-jewel-matte.mjs', 'portrait-jewel-composition.mjs',
]);
const shaderSyntax = /#version\s+300\s+es|\bprecision\s+(?:lowp|mediump|highp)|\buniform\s+\w+|\b(?:float|int|bool|vec[234]|mat[234]|void)\s+\w+\s*[(=;\[]/;

function compactShaderLiterals(source, file) {
  if (!shaderSyntax.test(source)) return source;
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const compactFragments = staticFragments.has(path.basename(file));
  const edits = [];
  function edit(part, transform) {
    const text = transform(part.text);
    if (text === part.text) return;
    const quoted = JSON.stringify(text);
    const template = quoted.slice(1, -1).replace(/\x60/g, '\\\x60').replace(/\$\{/g, '\\${');
    const replacement = part.kind === ts.SyntaxKind.TemplateHead ? '`' + template + '${'
      : part.kind === ts.SyntaxKind.TemplateMiddle ? '}' + template + '${'
      : part.kind === ts.SyntaxKind.TemplateTail ? '}' + template + '`'
      : quoted;
    edits.push({start: part.getStart(ast), end: part.end, replacement});
  }
  function visit(node) {
    if (ts.isTemplateExpression(node)) {
      const parts = [node.head, ...node.templateSpans.map(span => span.literal)];
      if (parts.some(part => shaderSyntax.test(part.text))) {
        for (const part of parts) edit(part, compactFragments ? compactShader : stripShaderComments);
      }
    } else if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && shaderSyntax.test(node.text)) {
      const isProgram = node.text.startsWith('#version 300 es');
      edit(node, compactFragments || isProgram ? compactShader : stripShaderComments);
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  // Nested templates produce disjoint source spans.
  for (const {start, end, replacement} of edits.sort((a, b) => b.start - a.start)) {
    source = source.slice(0, start) + replacement + source.slice(end);
  }
  return source;
}

export function compactReader({shaders = true, speech = true} = {}) {
  const sourceDir = path.resolve(import.meta.dirname, '../src');
  return {name: 'compact-queen-reader', setup(build) {
    build.onLoad({filter: /\.mjs$/}, async ({path: file}) => {
      if (!file.startsWith(sourceDir + path.sep)) return;
      if (path.basename(file) === 'catalogue.generated.mjs') return;
      const source = await readFile(file, 'utf8');
      const contents = speech && path.basename(file) === 'speech-basis.mjs'
        ? packSpeechBasis(source) : shaders ? compactShaderLiterals(source, file) : source;
      if (contents !== source) return {contents, loader: 'js'};
    });
  }};
}
