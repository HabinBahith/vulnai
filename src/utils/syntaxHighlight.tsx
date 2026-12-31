import type { ReactNode } from 'react';

const KEYWORDS = new Set([
  'import', 'from', 'export', 'default', 'function', 'async', 'await', 'return', 'const', 'let', 'var',
  'if', 'else', 'elif', 'for', 'while', 'try', 'except', 'catch', 'finally', 'throw', 'raise', 'new',
  'class', 'def', 'pass', 'with', 'as', 'in', 'not', 'and', 'or', 'True', 'False', 'None', 'true',
  'false', 'null', 'undefined', 'public', 'private', 'static', 'void', 'int', 'string', 'bool', 'struct',
  'fn', 'pub', 'use', 'match', 'package', 'func', 'defer', 'echo', 'require', 'FROM', 'WORKDIR', 'RUN',
  'COPY', 'ENV', 'ARG', 'USER', 'CMD', 'ENTRYPOINT', 'EXPOSE', 'ADD',
]);

const TOKEN_REGEX =
  /(\/\/.*$|#.*$|<!--[\s\S]*?-->|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g;

/**
 * Safe pure-JSX syntax highlighter (never uses dangerouslySetInnerHTML).
 * All code text is rendered as React text nodes.
 */
export function renderHighlightedLine(line: string, lineKey: string): ReactNode {
  if (!line) return ' ';
  const trimmed = line.trimStart();
  if (trimmed.startsWith('//') || trimmed.startsWith('#') || trimmed.startsWith('<!--')) {
    return <span className="text-[#5C7A6E] italic">{line}</span>;
  }

  const parts: ReactNode[] = [];
  let lastIndex = 0;
  TOKEN_REGEX.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = TOKEN_REGEX.exec(line)) !== null) {
    if (match.index > lastIndex) {
      parts.push(line.slice(lastIndex, match.index));
    }
    const token = match[0];
    const key = `${lineKey}-${match.index}`;

    if (token.startsWith('//') || token.startsWith('#') || token.startsWith('<!--')) {
      parts.push(
        <span key={key} className="text-[#5C7A6E] italic">
          {token}
        </span>
      );
    } else if (
      (token.startsWith('"') && token.endsWith('"')) ||
      (token.startsWith("'") && token.endsWith("'")) ||
      (token.startsWith('`') && token.endsWith('`'))
    ) {
      parts.push(
        <span key={key} className="text-[#F5B041]">
          {token}
        </span>
      );
    } else if (/^\d/.test(token)) {
      parts.push(
        <span key={key} className="text-[#FF8FA3]">
          {token}
        </span>
      );
    } else if (KEYWORDS.has(token)) {
      parts.push(
        <span key={key} className="text-[#29E3F5] font-medium">
          {token}
        </span>
      );
    } else {
      parts.push(token);
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < line.length) {
    parts.push(line.slice(lastIndex));
  }

  return parts;
}
