// A fence around a piece of the crowd markup: if it throws while rendering, only that piece is gone (or shows a
// short line instead), never the whole game page or the whole list of edits. Markup is an extra over the game.

import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Typography } from '@mui/material';

interface Props { children: ReactNode; what: string; line?: boolean }

export default class MkSafe extends Component<Props, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() { return { failed: true }; }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error(`[markup] ${this.props.what} failed`, error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return this.props.line
      ? <Typography sx={{ fontSize: 12.5, color: 'text.secondary', py: 1 }}>This edit cannot be shown.</Typography>
      : null;
  }
}
