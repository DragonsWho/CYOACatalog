// Numbered section of the Add-a-game forms (classic and drafts).

import { Box, Paper, Stack, Typography } from '@mui/material';

const Step = ({ n, title, hint, children }: {
  n?: number; title: string; hint?: string; children: React.ReactNode;
}) => (
  <Paper variant="outlined" sx={{ p: { xs: 2, sm: 2.5 } }}>
    <Stack direction="row" spacing={1.5} alignItems="baseline" sx={{ mb: hint ? 0.5 : 1.5 }}>
      {n && <Box sx={{
        width: 26, height: 26, borderRadius: '50%', flexShrink: 0,
        bgcolor: 'primary.main', color: 'primary.contrastText',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        fontSize: '0.85rem', fontWeight: 700, alignSelf: 'center',
      }}>
        {n}
      </Box>}
      <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>{title}</Typography>
    </Stack>
    {hint && (
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>{hint}</Typography>
    )}
    {children}
  </Paper>
);

export default Step;
