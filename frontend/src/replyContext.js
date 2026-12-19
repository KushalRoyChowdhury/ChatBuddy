// Shared helpers for the "reply to selected text" feature.
// A user message that quotes earlier text is stored/sent as:
//
//   ### Replying to
//   <quoted text>
//
//   ### Prompt
//   <actual prompt>

export const REPLY_HEADER = '### Replying to\n';
export const PROMPT_HEADER = '\n\n### Prompt\n';

export const buildReplyContent = (quoted, prompt) =>
  `${REPLY_HEADER}${(quoted || '').trim()}${PROMPT_HEADER}${prompt || ''}`;

export const parseReplyContent = (content) => {
  if (typeof content !== 'string' || !content.startsWith(REPLY_HEADER)) return null;
  const rest = content.slice(REPLY_HEADER.length);
  const idx = rest.indexOf(PROMPT_HEADER);
  if (idx === -1) return null;
  return {
    quoted: rest.slice(0, idx),
    prompt: rest.slice(idx + PROMPT_HEADER.length),
  };
};
