// The home page search fields (Title, Tags, Authors, by meaning) for the lab's catalog mode. They
// write the same URL params as HomePage (q, tags, authors, sem), and the favorites list filters by
// them, so the panel is the only search there. On the site this is HomePage's own panel; this copy
// only exists because the lab renders outside HomePage. Suggestions come from the shown set.

import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Autocomplete, Box, Button, Chip, IconButton, Paper, TextField, Tooltip, useTheme } from '@mui/material';
import FilterListIcon from '@mui/icons-material/FilterList';
import type { SxProps, Theme } from '@mui/material';
import TitleIcon from '@mui/icons-material/Title';
import LocalOfferIcon from '@mui/icons-material/LocalOffer';
import PersonSearchIcon from '@mui/icons-material/PersonSearch';
import PsychologyIcon from '@mui/icons-material/Psychology';
import CloseIcon from '@mui/icons-material/Close';
import { loadTagDictionary } from '../../../utils/tagDictionary';
import { fieldSx, textFieldSx } from './bar';

const listOf = (v: string | null) => (v || '').split(',').map((s) => s.trim()).filter(Boolean);
const iconSx: SxProps<Theme> = { ml: 1, mr: 1, fontSize: '1.2rem' };

interface Props {
  tagPool: string[];      // tag names in the shown set (suggestions)
  authorPool: string[];   // author names in the shown set (suggestions)
  titleHolder?: string;
  compact?: { expanded: boolean; toggle: () => void; foldCatalogFilters: boolean };
}

export default function HomeSearch({ tagPool, authorPool, titleHolder = 'Title...', compact }: Props) {
  const theme = useTheme();
  const [sp, setSp] = useSearchParams();
  const q = sp.get('q') || '';
  const sem = sp.get('sem') || '';
  const tags = listOf(sp.get('tags'));
  const authors = listOf(sp.get('authors'));
  const extra = !compact || compact.expanded;
  const period = sp.get('period');
  const format = sp.get('format');
  const active = tags.length + authors.length + Number(!!sem) + (compact?.foldCatalogFilters
    ? Number(!!sp.get('year') || (!!period && period !== 'all')) + Number(!!format && format !== 'all') : 0);
  const patch = (o: Record<string, string | null>) => setSp((prev) => {
    const n = new URLSearchParams(prev);
    Object.entries(o).forEach(([k, v]) => (v ? n.set(k, v) : n.delete(k)));
    return n;
  }, { replace: true });

  const [titleDraft, setTitleDraft] = useState(q);
  useEffect(() => setTitleDraft(q), [q]);
  useEffect(() => {
    const id = setTimeout(() => { if (titleDraft.trim() !== q) patch({ q: titleDraft.trim() || null }); }, 350);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [titleDraft, sp]);
  const [semDraft, setSemDraft] = useState(sem);
  useEffect(() => setSemDraft(sem), [sem]);
  const [tagDraft, setTagDraft] = useState('');
  const [authorDraft, setAuthorDraft] = useState('');

  // Canonical tag names: the whole dictionary (as on the home page), then the shown set.
  const [dict, setDict] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    let alive = true;
    loadTagDictionary().then((d) => { if (alive) setDict(new Map(d.tags.map((t) => [t.name.toLowerCase(), t.name]))); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  const canon = (raw: string): string | null => {
    const t = raw.trim();
    if (!t) return null;
    const neg = t.startsWith('-');
    const bare = (neg ? t.slice(1) : t).trim().toLowerCase();
    const name = dict.get(bare) ?? tagPool.find((n) => n.toLowerCase() === bare);
    return name ? (neg ? `-${name}` : name) : null;
  };
  const tagOptions = useMemo(() => [...new Set(tagPool)].sort((a, b) => a.localeCompare(b)), [tagPool]);
  const authorOptions = useMemo(() => {
    const n = authorDraft.trim().toLowerCase();
    return n ? [...new Set(authorPool)].filter((a) => a.toLowerCase().includes(n) && !authors.includes(a)).slice(0, 8) : [];
  }, [authorPool, authorDraft, authors]);

  const chipSx = (color: string, strike: boolean): SxProps<Theme> => ({
    borderColor: color, color: theme.palette.text.primary, height: '26px', fontSize: '0.85rem', borderRadius: '6px', m: '3px',
    textDecoration: strike ? 'line-through' : 'none',
    '& .MuiChip-label': { px: 1, fontWeight: 500 },
    '& .MuiChip-deleteIcon': { color, opacity: 0.7, fontSize: '18px', '&:hover': { color, opacity: 1 } },
  });
  const fSx = fieldSx(theme);

  return (
    <>
      <Box sx={{ display: 'flex', gap: 1, width: '100%', maxWidth: 1080, alignItems: { xs: 'stretch', md: 'center' }, flexDirection: { xs: 'column', md: 'row' } }}>
        <Paper elevation={0} data-lab="phoneSearch" sx={fSx}>
          <TitleIcon color="action" sx={iconSx} />
          <TextField fullWidth value={titleDraft} onChange={(e) => setTitleDraft(e.target.value)} placeholder={titleHolder} sx={textFieldSx}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); patch({ q: titleDraft.trim() || null }); } }} />
          {compact && <Button size="small" color="inherit" aria-expanded={compact.expanded} startIcon={<FilterListIcon />}
            onClick={compact.toggle} sx={{ flexShrink: 0, fontSize: 13, textTransform: 'none',
              color: active || compact.expanded ? 'primary.light' : 'text.secondary' }}>
            Filters{active ? ` (${active})` : ''}
          </Button>}
        </Paper>
        {extra && <Paper elevation={0} sx={fSx}>
          <LocalOfferIcon color="action" sx={iconSx} />
          <Autocomplete multiple freeSolo fullWidth disableClearable options={tagOptions} value={tags} inputValue={tagDraft}
            onInputChange={(_, v, reason) => { if (reason !== 'reset') setTagDraft(v); }}
            onChange={(_, v, reason, details) => {
              const neg = tagDraft.trim().startsWith('-');
              const picked = reason === 'selectOption' && details?.option ? String(details.option) : null;
              const out: string[] = [];
              (v as string[]).forEach((t) => {
                const c = tags.includes(t) ? t : canon(picked !== null && t === picked && neg && !t.startsWith('-') ? `-${t}` : t);
                if (!c) return;
                const bare = (x: string) => (x.startsWith('-') ? x.slice(1) : x).toLowerCase();
                const i = out.findIndex((x) => bare(x) === bare(c));
                if (i >= 0) out[i] = c; else out.push(c);
              });
              patch({ tags: out.join(',') || null });
              setTagDraft('');
            }}
            filterOptions={(opts, s) => {
              const raw = s.inputValue.trim();
              const n = (raw.startsWith('-') ? raw.slice(1) : raw).toLowerCase();
              return n ? opts.filter((o) => o.toLowerCase().includes(n) && !tags.includes(o) && !tags.includes(`-${o}`)).slice(0, 10) : [];
            }}
            renderTags={(value, getTagProps) => value.map((t, index) => {
              const neg = t.startsWith('-');
              const { key, ...rest } = getTagProps({ index });
              return <Chip key={key} {...rest} size="small" variant="outlined" label={neg ? t.slice(1) : t} sx={chipSx(neg ? theme.palette.error.main : theme.palette.success.main, neg)} />;
            })}
            renderInput={(params) => <TextField {...params} placeholder={tags.length ? '' : 'Tags (e.g. RPG, -Horror)'} sx={textFieldSx} />} />
        </Paper>}
        {extra && <Paper elevation={0} sx={fSx}>
          <PersonSearchIcon color="action" sx={iconSx} />
          <Autocomplete multiple freeSolo fullWidth disableClearable options={authorOptions} filterOptions={(o) => o} value={authors} inputValue={authorDraft}
            onInputChange={(_, v, reason) => { if (reason !== 'reset') setAuthorDraft(v); }}
            onChange={(_, v) => { patch({ authors: (v as string[]).map((a) => a.trim()).filter(Boolean).join(',') || null }); setAuthorDraft(''); }}
            renderTags={(value, getTagProps) => value.map((a, index) => {
              const { key, ...rest } = getTagProps({ index });
              return <Chip key={key} {...rest} size="small" variant="outlined" label={a} sx={chipSx(theme.palette.text.secondary, false)} />;
            })}
            renderInput={(params) => <TextField {...params} placeholder={authors.length ? '' : 'Authors...'} sx={textFieldSx} />} />
        </Paper>}
      </Box>
      {extra && <Box sx={{ display: 'flex', gap: 1, width: '100%', maxWidth: 820, alignItems: 'center' }}>
        <Paper elevation={0} sx={{ ...(fSx as object), ...(sem ? { borderColor: `${theme.palette.primary.main}80` } : {}) }}>
          <PsychologyIcon color={sem ? 'primary' : 'action'} sx={iconSx} />
          <TextField fullWidth value={semDraft} onChange={(e) => setSemDraft(e.target.value)} sx={textFieldSx}
            placeholder="...or describe what you want and search by meaning"
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); patch({ sem: semDraft.trim() || null, seed: null }); } }}
            slotProps={{
              input: {
                endAdornment: sem ? (
                  <Tooltip title="Clear the meaning search">
                    <IconButton size="small" onClick={() => { setSemDraft(''); patch({ sem: null }); }} aria-label="Clear the meaning search"><CloseIcon fontSize="small" /></IconButton>
                  </Tooltip>
                ) : null,
              },
            }} />
        </Paper>
      </Box>}
    </>
  );
}
