// Heading under which the related game is listed. Source = original, target = derived work:
// the source page lists the target as "Translation", the target page lists the source as
// "Original Version". Shared with the relationship editor preview.
export const relationshipPageLabels = (type: string): { onSourcePage: string; onTargetPage: string } => {
    switch (type) {
        case 'Translation': return { onSourcePage: 'Translation', onTargetPage: 'Original Version' };
        case 'Interactive Port': return { onSourcePage: 'Interactive Port', onTargetPage: 'Original Version' };
        case 'Static Port': return { onSourcePage: 'Static Port', onTargetPage: 'Original Version' };
        case 'Sequel': return { onSourcePage: 'Sequel', onTargetPage: 'Prequel' };
        case 'Expansion': return { onSourcePage: 'Expansion', onTargetPage: 'Base Game' };
        case 'DLC': return { onSourcePage: 'DLC', onTargetPage: 'Base Game' };
        case 'Inspired By': return { onSourcePage: 'Inspired Game', onTargetPage: 'Inspiration' };
        case 'Version': return { onSourcePage: 'Updated Version', onTargetPage: 'Previous Version' };
        default: return { onSourcePage: type, onTargetPage: `Source (${type})` };
    }
};
