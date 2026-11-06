// Relationship editor between cards (translation, port, version…). Lived in the Moderator Panel,
// now shared with the "Edit game" dialog. Only the game list source differs: the panel passes
// allGames (it loads the whole catalog anyway); the dialog passes nothing and we search PB as the
// user types — loading the whole catalog for one dialog is not OK.
//
// DB convention: source_game = the original, target_game = the work derived from it (translation,
// port, sequel, newer version…). Moderators never see source/target or arrows: every option is a
// full sentence with the real titles, plus a preview of how each page will list the link.

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
    Box, Typography, Autocomplete, TextField, Select, MenuItem, Button, ListSubheader,
    IconButton, List, ListItem, ListItemText, CircularProgress, SelectChangeEvent,
    Link, Tooltip
} from '@mui/material';
import DeleteIcon from '@mui/icons-material/Delete';
import { Link as RouterLink } from 'react-router-dom';
import {
    Game, GameRelationship, gameRelationshipsCollection, gameCanonicalKey,
    gamesCollection, pb
} from '../../pocketbase/pocketbase';
import { relationshipPageLabels } from '../CyoaPage/relationshipLabels';

type RelType = GameRelationship['relationship_type'];

// Read as "<derived> <phrase> <original>".
const DERIVED_PHRASE: Record<RelType, string> = {
    'Translation': 'is a translation of',
    'Interactive Port': 'is an interactive version (port) of',
    'Static Port': 'is a static image version (port) of',
    'Version': 'is a newer version of',
    'Sequel': 'is a sequel to',
    'Expansion': 'is an expansion / DLC for',
    'DLC': 'is a DLC for',
    'Inspired By': 'was inspired by',
};

const TYPE_GROUPS: { dbType: RelType; title: string; key: string }[] = [
    { dbType: 'Translation', title: 'Translation', key: 't' },
    { dbType: 'Interactive Port', title: 'Interactive port (static → interactive)', key: 'ip' },
    { dbType: 'Static Port', title: 'Static port (interactive → static images)', key: 'sp' },
    { dbType: 'Version', title: 'Newer / older version', key: 'v' },
    { dbType: 'Sequel', title: 'Sequel / prequel', key: 's' },
    { dbType: 'Expansion', title: 'Expansion / DLC', key: 'e' },
    { dbType: 'Inspired By', title: 'Inspired by', key: 'i' },
];

interface RelationshipOption {
    value: string;
    dbType: RelType;
    // true: the other game is the original (source), this game is the derived one (target).
    thisIsDerived: boolean;
}

const RELATIONSHIP_OPTIONS: RelationshipOption[] = TYPE_GROUPS.flatMap(({ dbType, key }) => [
    { value: `${key}_this_derived`, dbType, thisIsDerived: true },
    { value: `${key}_other_derived`, dbType, thisIsDerived: false },
]);

const GameName: React.FC<{ title?: string; which: 'this' | 'other' }> = ({ title, which }) => (
    <Box component="span">
        <Box component="span" sx={{
            fontSize: '0.65rem', fontWeight: 700, letterSpacing: 0.5, px: 0.5, mr: 0.5, borderRadius: 0.5,
            verticalAlign: 'middle',
            bgcolor: which === 'this' ? 'rgba(144,202,249,0.2)' : 'rgba(255,183,77,0.2)',
            color: which === 'this' ? '#90caf9' : '#ffb74d',
        }}>
            {which === 'this' ? 'THIS' : 'OTHER'}
        </Box>
        <strong>{title || (which === 'this' ? 'this game' : 'the other game')}</strong>
    </Box>
);

const RelationSentence: React.FC<{ dbType: RelType; derived: React.ReactNode; original: React.ReactNode }> = ({ dbType, derived, original }) => (
    <Box component="span" sx={{ whiteSpace: 'normal', lineHeight: 1.7 }}>
        {derived} {DERIVED_PHRASE[dbType] ?? `(${dbType}) of`} {original}
    </Box>
);

const fieldSx = { '& .MuiOutlinedInput-root': { '& fieldset': { borderColor: '#aaa' } } };

interface GameRelationshipEditorProps {
    selectedGame: Game;
    allGames?: Game[];
}

const GameRelationshipEditor: React.FC<GameRelationshipEditorProps> = ({ selectedGame, allGames }) => {
    const [relationships, setRelationships] = useState<GameRelationship[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const [targetGame, setTargetGame] = useState<Game | null>(null);
    const [selectedOptionValue, setSelectedOptionValue] = useState<string>('');
    const [langOriginal, setLangOriginal] = useState('');
    const [langTranslated, setLangTranslated] = useState('');
    const [descriptionThis, setDescriptionThis] = useState('');
    const [descriptionOther, setDescriptionOther] = useState('');
    const [isAdding, setIsAdding] = useState(false);

    // With a panel list filter locally; without, query PocketBase per input (debounced).
    const [search, setSearch] = useState('');
    const [foundGames, setFoundGames] = useState<Game[]>([]);
    const [isSearching, setIsSearching] = useState(false);
    const searchSeq = useRef(0);

    useEffect(() => {
        if (allGames) return;
        const q = search.trim();
        if (q.length < 2) { setFoundGames([]); setIsSearching(false); return; }
        const seq = ++searchSeq.current;
        setIsSearching(true);
        const timer = window.setTimeout(() => {
            gamesCollection
                .getList(1, 20, { filter: pb.filter('title ~ {:q}', { q }), sort: '-created' })
                .then((res) => {
                    if (seq !== searchSeq.current) return;  // response to a stale request
                    setFoundGames(res.items as Game[]);
                })
                .catch((err) => {
                    if (seq !== searchSeq.current) return;
                    console.error('GameRelationshipEditor: game search failed', err);
                    setFoundGames([]);
                })
                .finally(() => { if (seq === searchSeq.current) setIsSearching(false); });
        }, 300);
        return () => window.clearTimeout(timer);
    }, [search, allGames]);

    const availableTargetGames = useMemo(() => {
        const pool = allGames ?? foundGames;
        return pool.filter(game => game.id !== selectedGame.id);
    }, [allGames, foundGames, selectedGame.id]);

    const selectedOption = useMemo(() => {
        return RELATIONSHIP_OPTIONS.find(opt => opt.value === selectedOptionValue);
    }, [selectedOptionValue]);

    const thisName = <GameName which="this" title={selectedGame.title} />;
    const otherName = <GameName which="other" title={targetGame?.title} />;
    const sentenceFor = (opt: RelationshipOption) => (
        <RelationSentence
            dbType={opt.dbType}
            derived={opt.thisIsDerived ? thisName : otherName}
            original={opt.thisIsDerived ? otherName : thisName}
        />
    );

    const fetchRelationships = useCallback(async () => {
        if (!selectedGame?.id) return;
        setIsLoading(true); setError(null);
        try {
            const filter = `(source_game = "${selectedGame.id}" || target_game = "${selectedGame.id}")`;
            const result = await gameRelationshipsCollection.getFullList({ filter: filter, expand: 'source_game,target_game', sort: '-created' });
            setRelationships(result);
        }
        catch (err) {
            console.error("GameRelationshipEditor: fetch relationships failed", { gameId: selectedGame.id, error: err });
            setError("Failed to load relationships.");
        }
        finally { setIsLoading(false); }
    }, [selectedGame?.id]);

    useEffect(() => { fetchRelationships(); }, [fetchRelationships]);

    const handleDelete = async (relationshipId: string) => {
        if (!window.confirm("Are you sure you want to delete this relationship?")) return;
        try {
            await gameRelationshipsCollection.delete(relationshipId);
            setRelationships(prev => prev.filter(rel => rel.id !== relationshipId));
        }
        catch (err) {
            console.error("GameRelationshipEditor: delete relationship failed", { relationshipId, error: err });
            alert("Failed to delete relationship.");
        }
    };

    const handleAdd = async () => {
        if (!targetGame || !selectedOption) { alert("Please select the other game and what it is to this one."); return; }
        setIsAdding(true);
        try {
            const swap = selectedOption.thisIsDerived;
            const dbType = selectedOption.dbType;
            const payload: Partial<GameRelationship> = {
                source_game: swap ? targetGame.id : selectedGame.id,
                target_game: swap ? selectedGame.id : targetGame.id,
                relationship_type: dbType,
                // description_source is shown on the source page, description_target on the target page.
                description_source: (swap ? descriptionOther : descriptionThis).trim() || undefined,
                description_target: (swap ? descriptionThis : descriptionOther).trim() || undefined,
                source_language: dbType === 'Translation' ? langOriginal.trim() || undefined : undefined,
                target_language: dbType === 'Translation' ? langTranslated.trim() || undefined : undefined,
            };
            await gameRelationshipsCollection.create(payload);
            setTargetGame(null); setSelectedOptionValue(''); setLangOriginal(''); setLangTranslated(''); setDescriptionThis(''); setDescriptionOther('');
            await fetchRelationships();
        } catch (err) {
            console.error("GameRelationshipEditor: add relationship failed", { selectedOption: selectedOptionValue, thisGameId: selectedGame.id, otherGameId: targetGame?.id, error: err });
            alert(`Failed to add relationship: ${err instanceof Error ? err.message : 'Unknown error'}`);
        } finally { setIsAdding(false); }
    };

    const pageLabels = selectedOption ? relationshipPageLabels(selectedOption.dbType) : null;
    const thisPageLabel = pageLabels && (selectedOption!.thisIsDerived ? pageLabels.onTargetPage : pageLabels.onSourcePage);
    const otherPageLabel = pageLabels && (selectedOption!.thisIsDerived ? pageLabels.onSourcePage : pageLabels.onTargetPage);
    const otherTitle = targetGame?.title || 'the other game';
    const thisTitle = selectedGame.title || 'this game';

    return (
        <Box sx={{ mt: 3, borderTop: '1px solid #555', pt: 2 }}>
            <Typography variant="subtitle1" gutterBottom sx={{ color: '#e0e0e0' }}> Game Relationships </Typography>

            {isLoading && <CircularProgress size={24} />}
            {error && <Typography color="error">{error}</Typography>}
            {!isLoading && !error && relationships.length === 0 && ( <Typography variant="body2" sx={{ color: '#aaa' }}>No relationships yet.</Typography> )}
            {!isLoading && !error && relationships.length > 0 && (
                 <List dense sx={{ mb: 2 }}>
                     {relationships.map((rel) => {
                         const thisIsSource = rel.source_game === selectedGame.id;
                         const otherGame = thisIsSource ? rel.expand?.target_game : rel.expand?.source_game;
                         const other = <GameName which="other" title={otherGame?.title || 'Unknown game'} />;
                         const langs = rel.relationship_type === 'Translation' && (rel.source_language || rel.target_language)
                             ? `${rel.source_language || '?'} → ${rel.target_language || '?'}` : '';
                         return (
                             <ListItem
                                key={rel.id}
                                disableGutters
                                secondaryAction={
                                    <Tooltip title="Delete relationship">
                                        <IconButton edge="end" aria-label="delete" onClick={() => handleDelete(rel.id)} size="small">
                                            <DeleteIcon sx={{ color: '#aaa', '&:hover': { color: 'red'} }}/>
                                        </IconButton>
                                    </Tooltip>
                                }
                             >
                                <ListItemText
                                    primary={
                                        <Typography variant="body2" component="span">
                                            <RelationSentence
                                                dbType={rel.relationship_type}
                                                derived={thisIsSource ? other : thisName}
                                                original={thisIsSource ? thisName : other}
                                            />
                                            {langs && <Typography variant="caption" sx={{ color: '#aaa', ml: 0.5 }}>({langs})</Typography>}
                                        </Typography>
                                    }
                                    secondary={
                                        <>
                                            {(rel.description_source || rel.description_target) && (
                                                <Typography variant="caption" display="block" sx={{ color: '#bbb' }}>
                                                    {(thisIsSource ? rel.description_source : rel.description_target) && <span>Note here: "{thisIsSource ? rel.description_source : rel.description_target}" </span>}
                                                    {(thisIsSource ? rel.description_target : rel.description_source) && <span>Note on other page: "{thisIsSource ? rel.description_target : rel.description_source}"</span>}
                                                </Typography>
                                            )}
                                            {otherGame && (
                                                <Link component={RouterLink} to={`/game/${gameCanonicalKey(otherGame)}`} target="_blank" rel="noopener noreferrer" sx={{ fontSize: '0.75rem'}}>
                                                    View other game
                                                </Link>
                                            )}
                                        </>
                                    }
                                    secondaryTypographyProps={{ component: 'div' }}
                                />
                             </ListItem>
                         );
                     })}
                 </List>
             )}

            <Typography variant="subtitle2" sx={{ color: '#ccc', mt: 2, mb: 1 }}> Add New Relationship </Typography>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                 <Typography variant="caption" sx={{ color: '#aaa', mb: -0.5 }}>1. Find the other game</Typography>
                 <Autocomplete
                    options={availableTargetGames}
                    getOptionLabel={(option) => `${option.title || 'Untitled'} (ID: ${option.id})`}
                    value={targetGame}
                    onChange={(_, newValue) => setTargetGame(newValue)}
                    inputValue={allGames ? undefined : search}
                    onInputChange={allGames ? undefined : (_, v) => setSearch(v)}
                    filterOptions={allGames ? undefined : (x) => x}
                    loading={isSearching}
                    noOptionsText={
                        allGames
                            ? 'No games'
                            : search.trim().length < 2
                                ? 'Type at least 2 characters'
                                : (isSearching ? 'Searching…' : 'Nothing found')
                    }
                    renderInput={(params) => (
                        <TextField
                            {...params}
                            label={allGames ? 'Select the other game' : 'Find the other game by title'}
                            variant="outlined"
                            size="small"
                            InputProps={{
                                ...params.InputProps,
                                endAdornment: (
                                    <>
                                        {isSearching ? <CircularProgress color="inherit" size={18} /> : null}
                                        {params.InputProps.endAdornment}
                                    </>
                                ),
                            }}
                        />
                    )}
                    sx={{
                        '& .MuiOutlinedInput-root': {
                            '& fieldset': { borderColor: '#aaa' },
                            '&:hover fieldset': { borderColor: '#ccc' },
                            '&.Mui-focused fieldset': { borderColor: 'primary.main' },
                        },
                        '& .MuiInputLabel-root': { color: '#aaa' },
                        '& .MuiAutocomplete-input': { color: '#e0e0e0' },
                        '& .MuiAutocomplete-popupIndicator': { color: '#aaa'},
                        '& .MuiAutocomplete-clearIndicator': { color: '#aaa'}
                    }}
                    slotProps={{ paper: { sx: { bgcolor: '#333', color: '#e0e0e0' } } }}
                 />

                 <Typography variant="caption" sx={{ color: '#aaa', mb: -0.5 }}>2. Pick the sentence that is true</Typography>
                 <Select
                    value={selectedOptionValue}
                    onChange={(event: SelectChangeEvent) => setSelectedOptionValue(event.target.value as string)}
                    displayEmpty
                    fullWidth
                    size="small"
                    renderValue={(v) => {
                        const opt = RELATIONSHIP_OPTIONS.find(o => o.value === v);
                        return opt ? sentenceFor(opt) : <em>How are these two games related?</em>;
                    }}
                    sx={{
                        color: selectedOptionValue ? '#e0e0e0' : '#aaa',
                        '& .MuiSelect-select': { whiteSpace: 'normal' },
                        '& .MuiOutlinedInput-notchedOutline': { borderColor: '#aaa' },
                        '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: '#ccc' },
                        '&.Mui-focused .MuiOutlinedInput-notchedOutline': { borderColor: 'primary.main' },
                        '& .MuiSelect-icon': { color: '#aaa' }
                    }}
                    MenuProps={{ PaperProps: { sx: { backgroundColor: '#333', color: '#e0e0e0', maxHeight: 480 } } }}
                 >
                     {TYPE_GROUPS.flatMap(({ dbType, title }) => [
                         <ListSubheader key={`h_${dbType}`} sx={{ bgcolor: '#2a2a2a', color: '#999', lineHeight: '30px', fontSize: '0.75rem', textTransform: 'uppercase' }}>
                             {title}
                         </ListSubheader>,
                         ...RELATIONSHIP_OPTIONS.filter(o => o.dbType === dbType).map(opt => (
                             <MenuItem key={opt.value} value={opt.value} sx={{ whiteSpace: 'normal', pl: 3 }}>
                                 {sentenceFor(opt)}
                             </MenuItem>
                         )),
                     ])}
                 </Select>

                 {selectedOption && (
                     <Box sx={{ border: '1px dashed #666', borderRadius: 1, p: 1, bgcolor: 'rgba(255,255,255,0.03)' }}>
                         <Typography variant="caption" display="block" sx={{ color: '#aaa' }}>Result on the cards:</Typography>
                         <Typography variant="body2" sx={{ color: '#ddd' }}>
                             On <strong>{thisTitle}</strong>: <em>{thisPageLabel}:</em> {otherTitle}
                         </Typography>
                         <Typography variant="body2" sx={{ color: '#ddd' }}>
                             On <strong>{otherTitle}</strong>: <em>{otherPageLabel}:</em> {thisTitle}
                         </Typography>
                     </Box>
                 )}

                 {selectedOption?.dbType === 'Translation' && (
                     <Box sx={{ display: 'flex', gap: 1 }}>
                         <TextField
                             label="Original language"
                             placeholder="e.g. Korean"
                             value={langOriginal}
                             onChange={(e) => setLangOriginal(e.target.value)}
                             variant="outlined" size="small" fullWidth
                             InputLabelProps={{ style: { color: '#aaa' } }}
                             InputProps={{ style: { color: '#e0e0e0' } }}
                             sx={fieldSx}
                             helperText={`Language of ${selectedOption.thisIsDerived ? otherTitle : thisTitle}`}
                             FormHelperTextProps={{sx:{color:'#888'}}}
                         />
                         <TextField
                             label="Translated into"
                             placeholder="e.g. English"
                             value={langTranslated}
                             onChange={(e) => setLangTranslated(e.target.value)}
                             variant="outlined" size="small" fullWidth
                             InputLabelProps={{ style: { color: '#aaa' } }}
                             InputProps={{ style: { color: '#e0e0e0' } }}
                             sx={fieldSx}
                             helperText={`Language of ${selectedOption.thisIsDerived ? thisTitle : otherTitle}`}
                             FormHelperTextProps={{sx:{color:'#888'}}}
                         />
                     </Box>
                 )}

                 <TextField
                     label={`Note on "${thisTitle}" page (optional)`}
                     value={descriptionThis} onChange={(e) => setDescriptionThis(e.target.value)}
                     variant="outlined" size="small" fullWidth multiline minRows={1} maxRows={3}
                     InputLabelProps={{ style: { color: '#aaa' } }}
                     InputProps={{ style: { color: '#e0e0e0' } }}
                     sx={fieldSx}
                     helperText={`Shown next to the link to "${otherTitle}", so describe that game.`}
                     FormHelperTextProps={{sx:{color:'#888'}}}
                 />
                 <TextField
                     label={`Note on "${otherTitle}" page (optional)`}
                     value={descriptionOther} onChange={(e) => setDescriptionOther(e.target.value)}
                     variant="outlined" size="small" fullWidth multiline minRows={1} maxRows={3}
                     InputLabelProps={{ style: { color: '#aaa' } }}
                     InputProps={{ style: { color: '#e0e0e0' } }}
                     sx={fieldSx}
                     helperText={`Shown next to the link to "${thisTitle}", so describe this game.`}
                     FormHelperTextProps={{sx:{color:'#888'}}}
                 />

                <Button
                    variant="contained"
                    color="secondary"
                    onClick={handleAdd}
                    disabled={!targetGame || !selectedOptionValue || isAdding}
                    startIcon={isAdding ? <CircularProgress size={20} color="inherit" /> : null}
                >
                    Add Relationship
                </Button>
            </Box>
        </Box>
    );
};

export default GameRelationshipEditor;
