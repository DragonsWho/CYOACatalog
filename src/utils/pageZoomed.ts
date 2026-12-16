// The browser's own pinch zoom is on (the visual viewport is scaled). A view that takes pinch for its own zoom lets
// the browser's pinch through until the page is back at 1: a page zoomed before it (pinched on the catalog, iOS
// ignoring user-scalable=no, a reload restoring the scale) could otherwise never be zoomed out.
export const pageZoomed = (): boolean => (window.visualViewport?.scale ?? 1) > 1.01;
