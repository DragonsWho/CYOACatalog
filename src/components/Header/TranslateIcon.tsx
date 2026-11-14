import Box from '@mui/material/Box';
import { TRANSLATE_VIEWBOX, TRANSLATE_TEXT_PATH, TRANSLATE_ARROW_PATH } from './translateIconPaths';

// Translation desk icon: Hangul <-> "En" with two arrows. Traced shapes (no font dependency); wider than tall, so the
// height drives the size and the width follows the viewBox.
export default function TranslateIcon({ height, arrowColor = '#b8404b' }: { height: string; arrowColor?: string }) {
  return (
    <Box component="svg" viewBox={TRANSLATE_VIEWBOX} aria-hidden="true" sx={{ height, width: 'auto', display: 'block' }}>
      <path fill="currentColor" d={TRANSLATE_TEXT_PATH} />
      <path fill={arrowColor} d={TRANSLATE_ARROW_PATH} />
    </Box>
  );
}
