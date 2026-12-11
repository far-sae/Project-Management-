// A text the AI translated, with its line breaks kept. Plain text only: it is
// never read as markup, whoever wrote the original.
//
// With `fresh` (the translation was made in front of the person, just now) a
// short text comes in word by word and a long one rises in as one piece: the
// shared kit decides (AiMotion.tsx). A translation that was already there
// when the page opened does not move.
import React from 'react';
import { AiWords } from '@/components/common/AiMotion';
import { cn } from '@/lib/utils';

/** Above this many words the whole text comes in as one piece: word by word would keep people waiting. */
const WORDS_AT_MOST = 60;

export const TranslatedText: React.FC<{ text: string; fresh?: boolean; className?: string }> = ({ text, fresh = false, className }) => {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const words = text.split(/\s+/).filter(Boolean).length;
  const byWord = fresh && words <= WORDS_AT_MOST;
  return (
    <div className={cn('text-pretty break-words', fresh && !byWord && 'ai-rise-sm', className)}>
      {lines.map((line, i) => (
        // An empty line keeps its height, so paragraphs stay apart.
        <p key={i} className="min-h-[1em]">{byWord && line.trim() ? <AiWords text={line} /> : line}</p>
      ))}
    </div>
  );
};

export default TranslatedText;
