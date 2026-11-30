export function stripShaderComments(source) {
  return source.replace(/\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g, comment =>
    comment.startsWith('//') ? '' : (comment.match(/[\r\n]/g)?.join('') || ' '));
}

const word = /[\w.]/;
const operatorPair = /^(?:\+\+|--|<<|>>|&&|\|\||\^\^|[+*/%\-<>=!&^|]=|\/[/*])$/;

export function compactShader(source) {
  const uncommented = stripShaderComments(source);
  // Shader pieces can be interpolated. Keep a boundary separator if the
  // original piece had one, and preserve newlines on preprocessor directives.
  return uncommented.replace(/[ \t\r\n]+/g, (space, index) => {
    const before = uncommented[index - 1];
    const after = uncommented[index + space.length];
    const lineStart = uncommented.lastIndexOf('\n', index - 1) + 1;
    const directive = /^[ \t]*#/.test(uncommented.slice(lineStart, index + space.length + 1));
    if (directive) return /[\r\n]/.test(space) ? '\n' : ' ';
    if (after === '#' && /[\r\n]/.test(space)) return '\n';
    if (before === undefined || after === undefined) return ' ';
    return word.test(before) && word.test(after) || operatorPair.test(before + after) ? ' ' : '';
  });
}
