// Dismissible homepage strip for the newest `announcements` record; dismissal stores its id in
// localStorage until a newer one is posted.

import { useEffect, useState } from 'react';
import { Box, IconButton, Typography, Link as MuiLink } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import { Link as RouterLink } from 'react-router-dom';
import { Announcement, announcementsCollectionPublic } from '../../pocketbase/pocketbase';
import { linkify } from './linkify';

const DISMISSED_KEY = 'dismissed_announcement_id';

// Go inlines the newest announcement into the catalog HTML (main.go buildCatalogScriptTag) so the
// banner is there on first paint instead of pushing the grid down when a request returns.
function inlineAnnouncement(): Announcement | null {
  const a = (window as unknown as { __ANNOUNCEMENT__?: Announcement | null }).__ANNOUNCEMENT__;
  try {
    return a && localStorage.getItem(DISMISSED_KEY) !== a.id ? a : null;
  } catch {
    return a ?? null;
  }
}

export default function AnnouncementBanner() {
  const [announcement, setAnnouncement] = useState<Announcement | null>(inlineAnnouncement);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const res = await announcementsCollectionPublic.getList(1, 1, {
          sort: '-created',
          fields: 'id,title,body',
        });
        const latest = res.items[0] ?? null;
        if (!mounted) return;
        setAnnouncement(latest && localStorage.getItem(DISMISSED_KEY) !== latest.id ? latest : null);
      } catch {
        /* offline: keep the inlined one */
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  if (!announcement) return null;

  // a long post reads as a column of left-aligned lines; a one-liner stays centred
  const long = !!announcement.body && (announcement.body.length > 160 || announcement.body.includes('\n'));

  const handleDismiss = () => {
    localStorage.setItem(DISMISSED_KEY, announcement.id);
    setAnnouncement(null);
  };

  return (
    <Box
      sx={{
        position: 'relative',
        // same width as the search panel (~3 cards), so the strip doesn't span the whole grid
        maxWidth: 1080,
        mx: 'auto',
        px: { xs: 1.25, sm: 2.5 },
        py: 1,
        mb: 2,
        border: '1px solid',
        borderColor: 'primary.main',
        borderRadius: '10px',
        backgroundColor: (theme) => `${theme.palette.primary.main}14`,
      }}
    >
      <IconButton
        size="small"
        onClick={handleDismiss}
        aria-label="Dismiss announcement"
        sx={{ position: 'absolute', top: 4, right: 4 }}
      >
        <CloseIcon fontSize="small" />
      </IconButton>

      <Typography
        variant="subtitle2"
        sx={{ px: 4, textAlign: 'center', fontWeight: 700, color: 'text.primary' }}
      >
        {announcement.title}
      </Typography>

      <Typography
        variant="body2"
        sx={{ mt: 0.5, textAlign: long ? 'left' : 'center', color: 'text.primary', whiteSpace: 'pre-line' }}
      >
        {announcement.body ? linkify(announcement.body) : ''}
      </Typography>
      <Typography variant="body2" sx={{ mt: long ? 1 : 0, textAlign: 'center' }}>
        <MuiLink component={RouterLink} to="/log" underline="hover" sx={{ whiteSpace: 'nowrap' }}>
          See all updates
        </MuiLink>
      </Typography>
    </Box>
  );
}
