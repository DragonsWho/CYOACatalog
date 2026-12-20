import React, { useState, useEffect, useMemo, memo } from 'react';
import { Box, Chip, Typography, CircularProgress, Tooltip } from '@mui/material';
import { tagCategoriesCollection, TagCategory } from '../../pocketbase/pocketbase';

const CATEGORY_ORDER = [
  'Rating',
  'Interactivity',
  'POV',
  'Player Sexual Role',
  'Playtime',
  'Status',
  'Gameplay',
  'Genre',
  'Setting',
  'Tone',
  'Narrative Structure',
  'Power Level',
  'Visual Style',
  'Language',
  'Kinks',
];

const TAG_GROUPS: { [key: string]: number[][] } = { 
  Kinks: [[6], 
  [5], 
  [3], 
  [5], 
  [4], 
  [5], 
  [5], 
  [5], 
  [5], 
  [5], [8], [99]],
};
const TOOLTIP_DELAY = 1000;
const CHIP_HEIGHT = '24px';
const CHIP_FONT_SIZE = '0.8125rem';
const CHIP_PADDING = '0 8px';
const CHIP_BORDER_RADIUS = '4px';
const GAP = 0.75;
const CATEGORY_TITLE_MARGIN_BOTTOM = 0;
const CATEGORY_TITLE_FONT_WEIGHT = '500';
const SECTION_GAP = 0.5;

function DelayedTooltip({
  title,
  children,
  placement = 'bottom',
}: {
  title: string;
  children: React.ReactElement;
  placement?: 'bottom' | 'bottom-start';
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [timer, setTimer] = useState<NodeJS.Timeout | null>(null);

  function handleMouseEnter() {
    const newTimer = setTimeout(() => {
      setIsOpen(true);
    }, TOOLTIP_DELAY);
    setTimer(newTimer);
  }

  function handleMouseLeave() {
    if (timer) {
      clearTimeout(timer);
    }
    setIsOpen(false);
  }

  return (
    <Tooltip title={title} open={isOpen} onClose={handleMouseLeave} placement={placement} arrow>
      <span onMouseEnter={handleMouseEnter} onMouseLeave={handleMouseLeave}>
        {children}
      </span>
    </Tooltip>
  );
}

const TagSelector = memo(function TagSelector({
  selectedTags,
  onTagsChange,
  onLoad, grouped = false, categories,
}: {
  grouped?: boolean;
  categories?: TagCategory[];
  selectedTags: string[];
  onTagsChange: (tags: string[]) => void;
  onLoad?: () => void;
}) {
  const [tagCategories, setTagCategories] = useState<TagCategory[]>([]);
  const [loading, setLoading] = useState<boolean>(true);

  useEffect(() => {
    if (categories) { setTagCategories(categories); setLoading(false); return; }
    (async () => {
      try {
        const categories = await tagCategoriesCollection.getFullList({ expand: 'tags' });
        setTagCategories(categories);
        onLoad?.();
      } catch (err) {
        // Else a failed request left the component spinning forever.
        console.error('Failed to load tag categories:', err);
      } finally {
        setLoading(false);
      }
    })();
  }, [onLoad, categories]);

  const sortedCategories = useMemo(() => {
    const filteredCategories = tagCategories.filter(category => category.name !== 'Custom');
    
    return filteredCategories.sort((a, b) => {
      const indexA = CATEGORY_ORDER.indexOf(a.name);
      const indexB = CATEGORY_ORDER.indexOf(b.name);
      if (indexA === -1 && indexB === -1) return 0;
      if (indexA === -1) return 1;
      if (indexB === -1) return -1;
      return indexA - indexB;
    });
  }, [tagCategories]);

  function handleTagToggle(tagID: string, categoryID: string) {
    const category = tagCategories.find((cat) => cat.id === categoryID);
    if (!category) return;
    const categoryTags = selectedTags.filter((id) => category.tags.some((tag) => tag === id));
    if (selectedTags.includes(tagID)) onTagsChange(selectedTags.filter((id) => id !== tagID));
    else if (grouped && category.max_tags === 1) onTagsChange([...selectedTags.filter(id=>!category.tags.includes(id)),tagID]);
    else if (categoryTags.length < category.max_tags) onTagsChange([...selectedTags, tagID]);
  }

 

  function renderTagGroups(category: TagCategory, groupConfig: number[][] | undefined) {
    if (!groupConfig || groupConfig.length === 0) groupConfig = [[category.tags.length]];

    return groupConfig.map((row, rowIndex) => (
      <Box
        key={rowIndex}
        sx={{ display: 'flex', flexWrap: 'wrap', gap: GAP, mb: rowIndex < groupConfig!.length - 1 ? GAP : 0 }}
      >
        {row.map((groupSize, groupIndex) => {
          const startIndex =
            groupConfig
              .slice(0, rowIndex)
              .flat()
              .reduce((sum, size) => sum + size, 0) + row.slice(0, groupIndex).reduce((sum, size) => sum + size, 0);
          const groupTags = category.tags.slice(startIndex, startIndex + groupSize);

          return groupTags.map((tag) => {
            const isSelected = selectedTags.includes(tag);
            const isDisabled =
              !(grouped && category.max_tags === 1) && !isSelected &&
              selectedTags.filter((id) => category.tags.some((catTag) => catTag === id)).length >= category.max_tags;
            const catTag = category.expand?.tags?.find((catTag) => catTag.id === tag);

            return (
              <DelayedTooltip key={tag} title={catTag?.description ?? 'No description available'}>
                <Chip
                  label={catTag?.name ?? 'Unknown'}
                  onClick={() => handleTagToggle(tag, category.id)}
                  // @ts-expect-error - MuiChip props
                  variant={isSelected ? 'selected' : isDisabled ? 'inactive' : undefined}
                  size="small"
                  sx={{
                    height: CHIP_HEIGHT,
                    borderRadius: CHIP_BORDER_RADIUS,
                    '& .MuiChip-label': {
                      fontSize: CHIP_FONT_SIZE,
                      padding: CHIP_PADDING,
                    },
                  }}
                  disabled={isDisabled}
                />
              </DelayedTooltip>
            );
          });
        })}
      </Box>
    ));
  }

  function isMinimumTagsSelected(category: TagCategory) {
    const selectedTagsInCategory = selectedTags.filter((id) => category.tags.some((tag) => tag === id)).length;
    return selectedTagsInCategory >= category.min_tags;
  }

  if (loading) return <CircularProgress size={24} />;

  const renderCategory = (category: TagCategory) => (
    <Box
      key={category.id}
      sx={
        grouped
          ? {
              py: 1.4,
              borderTop: '1px solid',
              borderColor: 'divider',
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', sm: '160px 1fr' },
              gap: 1,
              '& .MuiChip-root': { height: 30, borderRadius: 1.25 },
              '& .MuiChip-label': { fontSize: 14 },
            }
          : undefined
      }
    >
      <DelayedTooltip title={category.description || 'No description available'} placement="bottom-start">
        <Typography
          variant="subtitle1"
          sx={{
            mb: CATEGORY_TITLE_MARGIN_BOTTOM,
            fontWeight: CATEGORY_TITLE_FONT_WEIGHT,
            display: 'inline-flex',
            alignItems: 'center',
          }}
        >
          {category.name}
          {grouped && category.min_tags > 0 && isMinimumTagsSelected(category) && (
            <Box component="span" sx={{ color: 'success.main', ml: 0.75 }}>
              ✓
            </Box>
          )}
          {!grouped && !isMinimumTagsSelected(category) && (
            <span style={{ color: 'red', marginLeft: '4px' }}>*</span>
          )}
        </Typography>
      </DelayedTooltip>
      <Box>{renderTagGroups(category, TAG_GROUPS[category.name])}</Box>
    </Box>
  );

  if (!grouped)
    return (
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: SECTION_GAP }}>
        {sortedCategories.map(renderCategory)}
      </Box>
    );
  const optional = sortedCategories.filter((c) => !c.min_tags);
  const count = optional.flatMap((c) => c.tags).filter((id) => selectedTags.includes(id)).length;
  return (
    <>
      {sortedCategories.filter((c) => c.min_tags > 0).map(renderCategory)}
      <Box component="details" sx={{ mt: 1, '& summary': { cursor: 'pointer', py: 1.25, color: '#ff9299' } }}>
        <summary>More tags · Genre, setting, language & more{count ? ` (${count} selected)` : ''}</summary>
        {optional.map(renderCategory)}
      </Box>
    </>
  );
});

export default TagSelector;
