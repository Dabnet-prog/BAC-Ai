import katex from 'katex';
import { useMemo } from 'react';

interface MathTextProps {
  text: string;
  latexList?: string[];
  className?: string;
}

function renderLatexToHtml(expr: string, displayMode: boolean): string {
  try {
    return katex.renderToString(expr.trim(), {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false,
    });
  } catch {
    return expr;
  }
}

export function MathText({ text, latexList, className = '' }: MathTextProps) {
  const segments = useMemo(() => {
    const parts: Array<{ kind: 'text' | 'inline' | 'block'; content: string }> = [];
    const regex = /(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null = regex.exec(text || '');

    while (match !== null) {
      if (match.index > lastIndex) {
        parts.push({ kind: 'text', content: text.slice(lastIndex, match.index) });
      }
      const token = match[0];
      if (token.startsWith('$$') && token.endsWith('$$')) {
        parts.push({ kind: 'block', content: token.slice(2, -2) });
      } else {
        parts.push({ kind: 'inline', content: token.slice(1, -1) });
      }
      lastIndex = match.index + token.length;
      match = regex.exec(text || '');
    }

    if (lastIndex < (text || '').length) {
      parts.push({ kind: 'text', content: text.slice(lastIndex) });
    }
    return parts;
  }, [text]);

  return (
    <div className={`space-y-2 ${className}`}>
      <div className="leading-[1.75] whitespace-pre-wrap break-words">
        {segments.map((seg, idx) => {
          if (seg.kind === 'text') {
            return <span key={idx}>{seg.content}</span>;
          }
          const html = renderLatexToHtml(seg.content, seg.kind === 'block');
          if (seg.kind === 'block') {
            return (
              <div
                key={idx}
                dir="ltr"
                className="my-2 overflow-x-auto rounded-lg bg-slate-100/70 dark:bg-slate-800/60 px-3 py-2 text-center"
                dangerouslySetInnerHTML={{ __html: html }}
              />
            );
          }
          return (
            <span
              key={idx}
              dir="ltr"
              className="ltr-island inline-block px-1 align-middle"
              dangerouslySetInnerHTML={{ __html: html }}
            />
          );
        })}
      </div>

      {latexList && latexList.length > 0 && (
        <div className="flex flex-wrap gap-2 pt-1">
          {latexList.map((expr, i) => (
            <div
              key={i}
              dir="ltr"
              className="ltr-island rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 px-3 py-1.5 overflow-x-auto"
              dangerouslySetInnerHTML={{ __html: renderLatexToHtml(expr, false) }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
