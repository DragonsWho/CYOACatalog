// Bare http(s) URLs in an announcement body become links (same-site ones stay in this tab).

import { ReactNode } from 'react';
import { Link as MuiLink } from '@mui/material';

const URL_RE = /(https?:\/\/[^\s<>()"']+[^\s<>()"'.,;:!?])/g;

export function linkify(text: string): ReactNode[] {
  return text.split(URL_RE).map((part, i) => {
    if (i % 2 === 0) return part;
    const own = /^https?:\/\/(www\.)?cyoa\.cafe(\/|$)/i.test(part);
    return (
      <MuiLink key={i} href={part} underline="hover" sx={{ wordBreak: 'break-all' }}
        {...(own ? {} : { target: '_blank', rel: 'noopener noreferrer nofollow' })}>
        {part}
      </MuiLink>
    );
  });
}
