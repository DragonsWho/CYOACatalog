// Review notes for the author (what changes and why), one per lab flag. "You" = the site owner reviewing the lab.

import type { ChoiceKey, LibFlag } from './flags';

export interface LabNote {
  id: LibFlag;
  group: string;
  title: string;
  sum: string;
  what: string;
  why: string;
  cost: 'S' | 'M' | 'L';
  phase: 0 | 1 | 2;          // 0: front only, data exists · 1: new `library` collection · 2: on top of it
  fix?: boolean;             // a gap of the current site, not only a better variant
  choice?: { key: ChoiceKey; options: [string, string][] };
  aside?: string;
}

const CARDS = 'Round 8 · Layout';
const TOOLS = 'Round 8 · Five shelf tools';
const DETAILS = 'Round 8 · Interaction';
const MENU = 'Round 9 · Your review';
const WAITING = 'Round 10 · Waiting for updates';
export const GROUPS = [
  'Where it lives and how it looks',
  'Finding your games',
  'Build marks',
  'Want to play',
  'Folders and notes',
  'Own rating and order',
  'View and settings',
  CARDS, TOOLS, DETAILS, MENU, WAITING,
];

export const ROUND_GROUPS = [CARDS, TOOLS, DETAILS];
export const REVIEW_GROUPS = [WAITING, MENU, ...ROUND_GROUPS, ...GROUPS.filter((g) => g !== MENU && g !== WAITING && !ROUND_GROUPS.includes(g))];

export const NOTES: LabNote[] = [
  {
    id: 'waitFolder', group: WAITING, cost: 'M', phase: 2,
    title: 'Waiting for updates: a bell and an automatic folder',
    sum: 'A bell next to the bookmark on the game page (and in the card menu): "tell me when this game is updated". The games sit in the automatic folder "Waiting for updates" with a pop-up explainer; an update brings a bell row and a push.',
    what: 'The bell rings (swings) when turned on and stays amber; catalog cards show an amber bell mark while you wait (a click stops it, with Undo). The folder sits above your own folders next to "Updated since my build", takes dropped cards, explains itself on hover, and marks the games updated since you started waiting. The server watches games.game_updated_at (owner/mod bump, scripts): everyone waiting gets one bell row per game (folded while unread) and a push. Profile → Notifications: "Notify me when a game I liked is updated" does the same for every liked game.',
    why: 'A liked game is often a game in progress – players came back to check by hand and missed updates. The heart stays a public vote; waiting is private and per game.',
    aside: 'Needs library.wait_at, users.notify_liked_updates and the notification type game_updated (pb_scripts/2026-12-16_game_update_watch.py). Pipeline re-downloads (update-game) do not move game_updated_at yet.',
  },
  {
    id: 'menuCopy', group: MENU, cost: 'S', phase: 1,
    title: '"Move to…" and "Duplicate to…" in the card menu',
    sum: 'Card ⋮ in My order by folders: move the game to another folder or add a copy there – no Ctrl + drag needed.',
    what: 'Two items in ⋮: "Move to…" – pick a folder (or Not in a folder) and the game goes there; "Duplicate to…" – the game stays here and also appears in the picked folder, first in its own order (secOrder) so the copy is easy to spot. Folders that already hold the game are not offered. Same for mouse and touch.',
    why: 'Ctrl / Alt + drag is undiscoverable and phones have no Ctrl at all. A menu is the familiar path, like "Copy to…" in a file manager.',
  },
  {
    id: 'folderPalette', group: MENU, cost: 'S', phase: 1,
    title: 'Folder colour from a palette',
    sum: 'Folders & notes → ⋯ → Change colour… opens a picker: any colour on top, preset swatches below.',
    what: 'A saturation / brightness square and a hue strip (as in Photoshop), a hex field and 20 preset swatches. The colour applies live. Off – each click takes the next of 8 colours.',
    why: 'Cycling through 8 colours is a lottery: the one you want may be seven clicks away, and two folders easily end up alike.',
  },
  {
    id: 'folderLetters', group: MENU, cost: 'S', phase: 0,
    title: 'Folder initials instead of colour dots (colour-blind friendly)',
    sum: 'On small cards each folder is its first letter in a ring of the folder colour instead of a 6 px dot (a ring, not a filled chip, so it is not mistaken for Tier).',
    what: 'The one-line footer shows up to three folders as letter chips in the folder colour. Variant "Always" – for everyone; "Setting" – dots stay by default, the switch is in ⚙ Favorites settings.',
    why: 'Dots differ only by colour – with colour blindness (about 1 in 12 men) two folders look the same. A letter reads without colour.',
    choice: { key: 'folderMarks', options: [['letters', 'Always'], ['setting', 'Setting in ⚙']] },
  },
  {
    id: 'plainLetters', group: MENU, cost: 'S', phase: 0,
    title: 'Folder initials: a plain coloured letter',
    sum: 'With "Folder initials" on: a bigger, bolder letter in the folder colour, no ring.',
    what: 'Off – the letter sits in a thin ring of the folder colour. On – the ring goes, the letter grows from 9.5 to 13.5 px and gets the heaviest weight. Needs "Folder initials instead of colour dots".',
    why: 'The ring is a frame around a tiny letter; a bare letter is easier to read at this size and takes less room.',
  },
  {
    id: 'gameShelf', group: MENU, cost: 'S', phase: 1,
    title: 'Game page: tier, folders and note in plain sight',
    sum: 'Screen "Game": a "My shelf · private" row under the action buttons – the tier, folder chips + "Add to a folder", the note.',
    what: 'Tier – the same chip as under the cards (S–D menu). Folders – chips of the folders the game is in, a click opens the tick list (+ New folder). The note – click and write, as under the cards. Before, all of this hid behind the bookmark (only the "Folders & note" link of the message after saving).',
    why: 'Rating or filing a game right after playing it is the natural moment – the page you are on, not the shelf.',
  },
  {
    id: 'marksBottom', group: MENU, cost: 'S', phase: 0,
    title: 'Catalog card marks in the byline row',
    sum: '♥ / note / bookmark on catalog cards move from the top-left corner (over the title) to the bottom line, before the counters.',
    what: 'Smaller round badges between the author and the 💬 / ♥ counters – the bottom line has room to spare. The empty bookmark still shows on hover. Needs "My marks on catalog cards".',
    why: 'In the corner the marks sat on top of the title and the cover art.',
  },
  {
    id: 'notesEverywhere', group: MENU, cost: 'S', phase: 1,
    title: 'Folders & notes on every search page, not only in Favorites',
    sum: 'The notes window stays with you on the plain catalog (heart off): jot a note or an @game link while browsing.',
    what: 'With the heart off the window (or its folded one-line note field) stays on screen; when closed, a round 📝 button in the bottom-right corner brings it back (on a phone it opens the drawer). Clicking a folder or "Updated since my build" there switches to Favorites with that folder. On the real site – the home page and the search page.',
    why: 'Ideas come while browsing the catalog, not while sorting favorites. Having to switch modes to write one line loses the thought.',
  },
  {
    id: 'noShelfTools', group: MENU, cost: 'S', phase: 0,
    title: 'No Shelf tools; "Updated since my build" is an automatic folder',
    sum: 'The Shelf tools dropdown goes. "Updated since my build" sits at the top of the folder list, made by the site.',
    what: 'In Folders & notes (and the folder chips) an italic row with a green ↻ icon and its count: click – only games updated after your last build; click again or pick a folder – off. You cannot rename it, drop cards on it or delete it. Pick a game, Saved views, Select games and Show all saved leave with the dropdown (selection lives on as the corner tick).',
    why: 'The dropdown hid one useful view behind a click and kept four the shelf can do without. A folder that fills itself is where people look for "what changed".',
  },
  {
    id: 'cornerSelect', group: MENU, cost: 'M', phase: 1,
    title: 'A quiet tick on every card; picked cards drag as a group',
    sum: 'Instead of a separate "Select games" mode: a small tick in the cover\'s top-right corner. Pick a few cards, drag one – they all go.',
    what: 'The whole 52 px corner is clickable, drawn over the Fresh / Bump badges. Games picked in different folder sections each leave their own section when the group moves to another one. The tick shows on hover (on touch screens it is always faintly there; once something is picked – on every card). Picked cards get a blue outline and stay clickable and draggable. Dragging a picked card carries the whole group (the ghost shows a stack and a count): into a folder, Want to play, My notes, a tier row, another folder section, or a new place in My order – as one block in the shown order. The bottom bar shows the count, All / Clear, Organize and ✕. Replaces Shelf tools → Select games and ⋮ → Select.',
    why: 'A separate select mode freezes the page: no drag, no menus, one more thing to enter and leave. A tick that is always there works like a file manager – pick, then move.',
  },
  {
    id: 'wantOnCover', group: MENU, cost: 'S', phase: 1,
    title: '"Want to play" on the cover with its date',
    sum: 'The bookmark and the date you saved it move from the footer to the cover corner, like the build badge.',
    what: 'A dark pill with the blue bookmark and the date in the top-left corner (above the author line on small covers). With "One build mark – on the cover" both pills stack there. The footer keeps the like, folders, rating and menu. The full history still lists everything.',
    why: 'The footer line is tight on small cards; the bookmark is a status of the game like the build, and reads at a glance on the cover.',
  },
  {
    id: 'lastFolderWarn', group: MENU, cost: 'S', phase: 1,
    title: 'Ask before taking a game out of its last folder',
    sum: 'Card ⋮ → unticking the only folder of a game asks first – the game would vanish from the list you look at.',
    what: 'A short dialog: "only folder – moves to Not in a folder", or, when no like, bookmark, build, note or rating keeps it, "leaves your Favorites" (red button). Other folder ticks work at once, as now.',
    why: 'One tap and the card is gone from the folder you are sorting, with no trace where it went.',
  },
  {
    id: 'oneBuildMark', group: MENU, cost: 'S', phase: 0,
    title: 'One build mark per card',
    sum: 'The build icon was on the cover and in the footer. Keep one: on the cover with the date, or only in the footer.',
    what: '"On the cover" – the cover badge gets the last build date (and ×N for several builds), the footer drops its build icon. "In the footer" – the cover badge is hidden, the footer keeps the build with its date. The full history (tap the marks) still lists everything.',
    why: 'The same icon twice on one card reads as two different things and takes footer room from the dates.',
    choice: { key: 'buildMarkAt', options: [['cover', 'On the cover'], ['footer', 'In the footer']] },
  },
  {
    id: 'compactMarks', group: CARDS, cost: 'S', phase: 0,
    title: 'One line for dates and marks',
    sum: 'Small cards show the date that explains the order. Tap the marks for all dates and folders.',
    what: 'The date beside the leading icon follows Date added or Last build. Extra marks and folder colors use the space left before the rating and menu. Five stars become a single rating button. Try a bookmarked game with a build and two folders.',
    why: 'A game with several dates used to push every card in its row down. One stable line keeps the next row aligned without losing the history.',
  },
  {
    id: 'compactAuthors', group: CARDS, cost: 'S', phase: 0,
    title: 'More room for the author',
    sum: 'Tighter counters and margins on small covers give the author all remaining space.',
    what: 'The byline uses smaller counter icons, less padding and a compact ellipsis. Hover to read every author. Compare a long name beside two three-digit counts.',
    why: 'Four visible letters rarely identify an author. The half-width cap wasted room on games with short counters.',
  },
  {
    id: 'compactTitles', group: CARDS, cost: 'S', phase: 0,
    title: 'Titles that fit small covers',
    sum: 'Up to three shorter lines, clear of the build and update badges.',
    what: 'Small covers get a smaller title with room for long words. The large view keeps its usual type. On a 320 px phone two small cards still fit side by side.',
    why: 'The catalog title size cut off version numbers and subtitles. They often distinguish two similar covers.',
  },
  {
    id: 'quietNotes', group: CARDS, cost: 'S', phase: 1,
    title: 'Borderless card notes',
    sum: 'Read a line of your note. Hover or focus an empty slot to add one. Touch screens keep a visible hint.',
    what: 'Open a note to write in a wider editor without moving the grid. Save with Ctrl or Cmd + Enter, Save, or a click outside. Escape or Cancel discards the draft.',
    why: 'Repeated empty outlines compete with covers. A consistent baseline also stops long notes stretching just one row.',
  },
  {
    id: 'stableHead', group: CARDS, cost: 'S', phase: 0,
    title: 'One header above the first row',
    sum: 'The first month or folder shares the result line. Switch between Date added, Most liked and My order.',
    what: 'The left side names the first group. The center shows the count and order. A chosen folder stays removable even with the folder window closed. On narrow screens the count takes priority. Sorting and filtering skip the drag animation.',
    why: 'Moving covers make it easy to click the wrong game when comparing orders. The first group can use space that was already there.',
  },
  {
    id: 'phoneSearch', group: CARDS, cost: 'S', phase: 0,
    title: 'Shorter search on phones',
    sum: 'Keep the title, sorting and personal marks visible. Filters shows how many other criteria are active.',
    what: 'Below 900 px the other three fields fold into Filters. On phones, period, year and format join them on the shelf. The compact layout also removes duplicate side padding and keeps related controls together.',
    why: 'On a small phone the search panel used to fill most of the first screen before a single game appeared.',
  },
  {
    id: 'savedViews', group: TOOLS, cost: 'M', phase: 0,
    title: 'Saved views',
    sum: 'Shelf tools → Save this view. Give a repeated search a name and reopen it later.',
    what: 'Try Liked + No build and a tag. Save the view, change filters and open it again. Each view remembers the search, filters, folder and sort for this layout. It runs against the current collection each time. Manage names or delete views from the same menu.',
    why: 'A hand-maintained folder goes stale as soon as you make another build. A saved search keeps itself current.',
    aside: 'Private to this browser and data mode. A missing folder or disabled filter is reported before a view can be applied.',
  },
  {
    id: 'sinceBuild', group: TOOLS, cost: 'S', phase: 0,
    title: 'Updated since my build',
    sum: 'Shelf tools → Updated since my build. See which games changed after you last played.',
    what: 'Compares the game update date with the latest known build, including notebook builds when enabled. A roulette bump or a comment does not qualify. The count follows the other filters. Make another build to clear the game from this view.',
    why: 'An old favorite may have new choices. Checking every page or relying on the short-lived Updated badge misses them.',
    aside: 'Needs Build marks. Demo includes sample updates. My likes uses recorded dates only.',
  },
  {
    id: 'batchEdit', group: TOOLS, cost: 'M', phase: 1,
    title: 'Organize several games at once',
    sum: 'Shelf tools → Select games, or ⋮ → Select on a card. Choose a folder or change bookmarks together.',
    what: 'In either card grid, select individual games or all results, including those behind Show more. A game in two folders counts once. The action preview names the destination. One folder mode moves games. Labels mode preserves their other folders. Escape exits selection.',
    why: 'Sorting a backlog one menu at a time is slow, especially on touch screens. A visible count makes the scope clear before any edit.',
  },
  {
    id: 'quickLook', group: TOOLS, cost: 'M', phase: 0,
    title: 'Quick view',
    sum: 'Card ⋮ → Quick view, or tap the marks on a small card. Browse with arrows.',
    what: 'See the whole title, authors, cover, description, dates, folders and personal note. Rate or bookmark here. Left and right follow this set of results. Close to return to the grid.',
    why: 'Comparing games with similar names should not take a dozen browser tabs. The usual click on a cover still opens the game.',
  },
  {
    id: 'pickOne', group: TOOLS, cost: 'S', phase: 0,
    title: 'Pick a game for me',
    sum: 'Shelf tools → Pick a game. Draw one match at a time without repeats.',
    what: 'Filter to a mood or a folder, then draw from all matching games. Go back to a previous pick, try another or start a new round when all are seen. Closing leaves the shelf order alone.',
    why: 'Shuffling hundreds of covers still leaves hundreds of decisions. A single suggestion is easier to act on.',
  },
  {
    id: 'undoChanges', group: DETAILS, cost: 'M', phase: 0,
    title: 'Undo removals and bulk edits',
    sum: 'An Undo action restores the last removal, folder deletion or batch while its message is visible.',
    what: 'Try removing a bookmark from Want to play, deleting a folder or organizing several games. Undo restores the affected data, including folder positions, without rewinding your search.',
    why: 'A removed game may disappear immediately from the current filter. Finding it again to fix a slip can be difficult.',
  },
  {
    id: 'scopedFilters', group: DETAILS, cost: 'S', phase: 0,
    title: 'Predictable filter resets',
    sum: 'Keep the shelf open on the last filter click. Clear hidden restrictions with Show all saved.',
    what: 'All saved clears active personal filters first. Press it again to leave. Empty results offer a reset, including on the standalone page. Hidden sorts, folders, notes and ratings stop affecting searches and exports. Old data stays available when its switch returns.',
    why: 'An invisible filter can make a collection appear empty. Cycling a mark to off should keep you on the same shelf.',
  },
  {
    id: 'safeFolders', group: DETAILS, cost: 'S', phase: 1,
    title: 'Folder controls at any height',
    sum: 'Reach folder actions by touch and keyboard, including in a short window.',
    what: 'Manage folders from the compact folder strip. The menu stays reachable on phones. Confirm deletion with a count of affected games.',
    why: 'Hover-only menus disappear on phones. A long folder list used to hide management even on a large screen.',
  },
  {
    id: 'safeDrag', group: DETAILS, cost: 'S', phase: 0,
    title: 'Safer drag and tier drops',
    sum: 'Dropping outside cancels. Dropping into the same tier keeps the exact score.',
    what: 'Try moving a 9/10 within S, copying to a folder that already contains the game, or releasing after leaving a drop target. The drop strip is bounded even with many folders.',
    why: 'A preview should not silently reorder a list on a missed drop. A tier represents two possible scores.',
  },
  {
    id: 'safeShare', group: DETAILS, cost: 'S', phase: 0,
    title: 'Accurate copy and sharing',
    sum: 'Show what goes into a tier list and confirm clipboard success only after it happens.',
    what: 'By rating counts rated games only. Links and notes stay available in list formats. If the browser denies copying, the text is selected for manual copying. Empty charts cannot be exported.',
    why: 'A false confirmation can cause someone to paste old clipboard contents into a public post.',
  },
  {
    id: 'reviewPanel', group: DETAILS, cost: 'S', phase: 0,
    title: 'Compact review panel',
    sum: 'Keep switches within reach on a small screen. Open a title for the reasoning.',
    what: 'A fresh visit opens the shelf with both windows folded away. Your window preferences take priority. Use the Round 8 checkbox to compare this round with your previous settings. Reset asks before discarding sandbox work.',
    why: 'On a laptop, the two open windows hid the first group and Shelf tools. A smaller, scrollable panel keeps every switch reachable even after resizing.',
  },
  {
    id: 'page', group: GROUPS[0], cost: 'M', phase: 0,
    title: 'Where Favorites live: a catalog mode or a page of its own',
    sum: '"Catalog mode" (your idea): ♥ in the home bar turns on Favorites on top of the catalog\'s search, filters and orders',
    what: '"Catalog mode": the heart in the home sort bar (now "Only what I liked") = "Favorites". Press it – your games instead of the catalog, and everything above works on them: the Title / Tags / Authors / "by meaning" fields, the Fresh / Release / Most liked / Discussed / Random orders, period, release year, format. The bar itself does not change by a single button (it used to jump in width). Right under it – the favorites row in the same pills: own orders Last build / My rating / My order (same direction colors as the bar\'s orders), shelves, folders, view, Copy, ⚙. No separate heading – same page, only ♥ is lit. At rest (no order button pressed) – by date added. "Own page" – the round 1 variant (/favorites with its own dropdown). The "Favorites" item in the avatar menu leads to /?liked=1. Unticked – the "Liked Games" section in the profile, as now.',
    why: 'Your idea 11.12: ♥ on the home page already stacks on every order – so Favorites is the catalog filtered by "mine". Nothing new to learn, all catalog filters come for free, and "Random" over favorites is a ready answer to "what to play tonight". Second feedback 11.12: the favorites row stood out, "like part of another project" – now it is drawn with the same buttons as the home bar.',
    aside: 'In "Demo" the lab fakes a sign-in, otherwise the bar would not show ♥ (it writes nothing). The lab\'s search fields are a copy of the home fields (same URL params); on the site these will be the home fields themselves. Favorites mode loads all own games at once (hundreds, not thousands) and filters/sorts on the client – the same way the home page already filters "by meaning" and Random results: the server cannot sort by Date added / Last build / My rating without a join.',
    choice: { key: 'place', options: [['catalog', 'Catalog mode'], ['page', 'Own page']] },
  },
  {
    id: 'cardSize', group: GROUPS[0], cost: 'S', phase: 0,
    title: 'Card size by view',
    sum: 'Cards and Small cards on the toolbar. Tier cover size in settings.',
    what: 'The grid fits as many columns as possible. Medium and large tier covers include titles.',
    why: 'Keep a dense overview and switch to larger covers when comparing games.',
    aside: 'The same button can later be given to the whole catalog – it sits in the same row as the format.',
  },
  {
    id: 'panels', group: GROUPS[0], cost: 'M', phase: 0,
    title: 'Folders and notes – one floating window, like the static notebook (decided 11.12)',
    sum: 'the left column is gone (it made cards smaller than the catalog\'s): "Folders & notes" – a window in the static games\' notebook style',
    what: 'One window over the page, looking like the static notebook\'s window: a header with a "handle", dark grey, rounded. Drag it by any spot except buttons and text; pull an edge or corner to resize; bring it within 18px of the screen edge – it snaps (that side loses its border). "–" folds it to the header, "×" hides it – the sheet button in the favorites row opens it again. Position, size and open/closed are remembered. Inside: folders on top, notes below (they stretch with the window). On a phone – a slide-out panel with tabs. Unticked – as in round 1 (folders on the left, notes on the right).',
    why: 'You said: folders and notes in a floating window, roughly like the static games\' notebook, in the same style. The grid also got its full width back: "big" cards are now exactly catalog-sized – the 280px column used to squeeze them.',
    aside: 'The window is a simplified copy of the notebook\'s PcWindow (without its S/M/L sizes for points). On the site a shared "window shell" can serve both.',
  },
  {
    id: 'heartWords', group: GROUPS[0], cost: 'S', phase: 0,
    title: 'The heart = "Like", not "Upvote"; after a like – "Added to your Favorites" (decided 11.12)',
    sum: 'on the game page the heart\'s tooltip now literally says "Upvote" – change the words and show where the game went',
    what: 'The heart\'s tooltip on the game page is "Upvote" / "Remove upvote" (as in the site code). Ticked: "Like – shows the author you liked it and keeps it in your Favorites", after a like – a toast "Added to your Favorites · Open" (opens the catalog with ♥ pressed). See the "Game" screen. You said "yes" – on the site we change it everywhere.',
    why: 'People take the heart for an upvote not by mistake: the site itself calls it that, the counter is public and "Most liked" runs on it. No point arguing – the heart really is a vote. More honest to say it plainly: a like = a vote + the game lands on your shelf, and say it at the moment of the like. Then "where is my list?" stops being a mystery.',
    aside: 'We do NOT turn the heart into a pure "favorite" and do not hide the counter – that would break "Most liked" and people\'s habit. For "save without voting" – a separate "Want to play" bookmark (the "Want to play" group).',
  },
  {
    id: 'sorts', group: GROUPS[1], cost: 'S', phase: 0,
    title: 'Orders',
    sum: 'Newest in catalog / Date added / Last build / Most liked / Release date, ↑↓ reverse, month headings',
    what: 'In catalog mode the home bar sets the order (Fresh, Release, Most liked, Discussed, Random), and the own orders are the first group of the favorites row: Last build (a clock – not to mix up with the Built shelf), My rating, My order; click – descending, again – reversed (red), a third – back to rest, as in the bar; on the own page – a "Sort" dropdown and a direction button. "Last build" – by the date of the last build (builds have dates), "Release date" – by release date (release_date is filled by the harvester), "Most liked" – by the shared counter. Date orders get headings "December 2026", "November 2026"… "Date added" is grey until like dates are on. "Own rating" and "My order" add "My rating" and "My order".',
    why: 'A direct user request ("a way to sort your own favorite CYOAs"). Now there is one order – by the date the game entered the catalog, which means nothing to a person. Everything except "Date added" needs no schema: the data is already in games and builds.',
  },
  {
    id: 'likeDates', group: GROUPS[1], cost: 'M', phase: 1,
    title: 'Like dates (from today on)',
    sum: 'remember when you liked; old likes honestly go to an "Earlier" block',
    what: 'A like is stored as the user id in the games.upvotes array – there is no date and never was. Ticked, a like writes the date into your shelf record (a new collection): "♥ 4 Dec" on the card, the "Date added" order, month headings. All likes before launch – one block "Earlier – liked before dates were kept", inside by catalog date. In "My likes" mode all of yours will be in "Earlier" – that is how it looks for everyone on day one; in "Demo" the dates are made up to show how it looks half a year later.',
    why: '"What did I like recently" is the most natural order; without it the shelf feels like a dump. Old dates cannot be recovered – an honest "Earlier" block beats an invented order.',
    aside: 'A new collection library (user, game, liked_at, want_at, note, rating, folders, pos); existing ones untouched; the /api/custom/upvotes/{id} handler also writes liked_at. New collections are fine for us, but the script goes to your review.',
  },
  {
    id: 'shelves', group: GROUPS[1], cost: 'S', phase: 0,
    title: 'Shelf filters',
    sum: 'All, Liked and Want to play in the standalone layout',
    what: 'A single build filter cycles through built, no build and off. Search and folder filters still apply.',
    why: 'A build for us = "played/built" (your decision 04.07: "played = an attached build"). So the shelf splits itself into "built" and "not yet" – a free "to come back to" list, without manual playing/finished/dropped statuses. The look matches the bar so the page does not look foreign (feedback 11.12).',
  },
  {
    id: 'search', group: GROUPS[1], cost: 'S', phase: 0,
    title: 'Search – the home fields, and over own notes',
    sum: 'no separate field: Title / Tags / Authors / "by meaning" from the home page search your favorites; Title – also notes and folders',
    what: 'The home fields work over your games with the catalog\'s rules: tags "RPG, -Horror", authors, year, format. Ticked, "Title" in favorites also searches the text of your notes and folder names (field hint "Title or my note..."), and tag and author suggestions come from your games. "By meaning" – only your games stay from the meaning search answer, by match score, above the grid "N of your favorites among the closest by meaning". Unticked – the same fields, but title only.',
    why: 'You said: the home fields already exist, a separate field is extra, they just have to work in favorites. "I surely liked a game with dragons, what was it called" – a search over your own note solves it better than the site-wide search.',
    aside: 'The meaning search now returns the closest games of the whole catalog (a few dozen) – few favorites get in. The site needs a "score meaning for these ids" endpoint (or a bigger k); that is a search service change, no schema. Locally (./lab) the meaning service is not running – the field answers "did not respond", same as the home page in dev; works on prod.',
  },
  {
    id: 'buildMarks', group: GROUPS[2], cost: 'S', phase: 0,
    title: 'Build marks under the card',
    sum: 'not only the badge on the cover: number of builds and the last date; built but unliked games are on the shelf too',
    what: 'The white "You made a build" badge on the cover stays. Ticked, a line under the card: ♥ (date) · bookmark · build badge "2 · 4 Dec". Games with a build land on the shelf even if unliked. The tooltip – how many builds and when the last one.',
    why: 'You asked for "made a build" marks to be visible in the list. A badge without a date does not answer "when did I play it", and that is exactly the order by playthroughs. Now a built but unliked game drops out of "favorites" entirely.',
  },
  {
    id: 'staticBuilds', group: GROUPS[2], cost: 'S', phase: 0, fix: true,
    title: 'Notebook builds (static) count too',
    sum: 'the "made a build" badge now sees only interactive (builds); notebook builds on static games – no',
    what: 'The card badge and the "Built" shelf take games from the builds collection – only the cheat menu of interactive games writes there. A build in the static notebook (notebook_chunks) is not marked at all. Ticked, notebook runs with at least one line count as a build: notebook badge and date. In "My likes" mode only this browser\'s runs are read (usually none on localhost) – see "Demo".',
    why: 'Static is half the catalog, and the notebook is for everyone since 25.11. Without this "Built" lies on exactly half the games.',
    aside: 'On the site – an id-only query over notebook_chunks (own records, game field), as now for builds. No schema change.',
  },
  {
    id: 'wantBtn', group: GROUPS[3], cost: 'M', phase: 1,
    title: '"Want to play" bookmark on the game page',
    sum: 'a private "want to play" apart from the heart; three button styles',
    what: 'The "Game" screen. "Icon" – a bookmark next to the heart: tap = save, toast "Saved · Folders & note". "▾ at the heart" – no separate button, an arrow at the heart opens "Save to…" (Want to play, folders, note, rating), like YouTube\'s "Save to playlist". "Text button" – "Want to play", after saving with ▾ and the same menu (like Goodreads\' "Want to read"). Saved games are on the "Want to play" shelf; when a build appears, the game moves to "Built" by itself, marked "played".',
    why: 'Now the only way to put a game aside "for later" is a like – and the person votes for a game they have not played, inflating "Most liked". The bookmark removes the conflict: heart = "liked it" (public), bookmark = "want to play" (private). This is your roadmap decision (04.07). I recommend "Icon": one button, one tap, clear without words. "▾" is more compact but hides the feature; the text button is the clearest but long in an already long row.',
    choice: { key: 'wantStyle', options: [['icon', 'Icon'], ['split', '▾ at the heart'], ['text', 'Text button']] },
  },
  {
    id: 'cardMark', group: GROUPS[3], cost: 'M', phase: 1,
    title: 'My marks on catalog cards + bookmark on hover',
    sum: 'on the home page and in search: ♥ "you liked", a sheet with your note, a bookmark; an empty bookmark – on hover',
    what: 'The "Catalog" screen. Circles in the card\'s top right corner: heart (you liked), sheet (your note – as text in a tooltip), bookmark (in Want to play). On a PC the empty bookmark appears on hover – save without opening the game; on a phone it is always visible. Can be turned off in shelf settings.',
    why: 'Scrolling the home page you see at once what is already yours and what you wrote about a game. Saving "for later" right from the feed is the bookmark\'s main use; otherwise few will find it.',
    aside: 'As with the build badge now: a separate id-only query per user; nothing personal goes into the shared cacheable catalog answer (CF cache rule).',
  },
  {
    id: 'folders', group: GROUPS[4], cost: 'M', phase: 1,
    title: 'Folders',
    sum: 'own folders with a color: in the "Folders & notes" window on a PC, in a slide-out panel on a phone; a game in several folders or in one',
    what: 'A folder list with a color dot and a count, "+ New folder", ⋯ → rename / color / delete (games stay); where it sits – the "Folders and notes" item. In the card\'s ⋮ menu – folder checkboxes and "New folder…"; with live drag a card can simply be dropped on a folder. Variants: "Labels" – like mail labels: one game can go into several folders at once (both "Fantasy" and "To recommend"), it shows in both. "One folder" – like folders on a computer: a game has exactly one folder; put it in "Fantasy" – it left "To recommend".',
    why: 'A direct request. I recommend "Labels": people sort along different axes (genre, "to recommend", "wait for an update"), and a game honestly lands in several. "One folder" is more familiar from computers, but forces a choice – that is friction.',
    choice: { key: 'folderMode', options: [['labels', 'Labels (several)'], ['single', 'One folder']] },
  },
  {
    id: 'notes', group: GROUPS[4], cost: 'S', phase: 1,
    title: 'A note under every card',
    sum: 'private text: two lines under the card, click – edit',
    what: 'Click Add note below either card style. Click away or press Ctrl+Enter to save, Esc to cancel. The title field also searches private notes.',
    why: 'A direct request. A note on a game – "what I built", "where to continue", "who to recommend it to". Comments do not fit: they are public.',
  },
  {
    id: 'desk', group: GROUPS[4], cost: 'M', phase: 1,
    title: 'Shared shelf notebook (My notes) – one mode',
    sum: 'you can always click and write, and game links stay live: hover – the game card, click – open',
    what: 'No more View / Edit modes and no markup (the "- [ ]" checkboxes are gone): just text. "@" + letters – game suggestions with covers, the chosen one is inserted as a link chip right in the text; Backspace erases the whole chip. Hover a link – a mini card pops up (cover, title, author); click – open the game (in the lab – the "Game" screen), Ctrl+click or middle button – in a new tab. A card from the grid can be dragged into notes – it is appended as a link (while dragging "My notes" is also in the strip on top). "Demo" already has a couple of lines with links.',
    why: 'You said: nobody will switch modes and format md – let there be one middle ground: you can always start writing, but links work. This is the postponed Desk from the notebook v2 concept (12.10: "notes with @ chips"); the shelf is its natural home, the games for @ are right at hand.',
    aside: 'The editor is contentEditable: a link is a non-editable piece inside the text; still stored as plain text with @[title](id), so the server format does not change. Storage – one record per user next to the shelf.',
  },
  {
    id: 'rating', group: GROUPS[5], cost: 'S', phase: 1,
    title: 'Own rating (private)',
    sum: 'S–D tiers, 1–5 stars or 1–10; the "My rating" order; visible to no one and not part of the shared rating',
    what: 'Under the card – a tier chip (colored S/A/B/C/D), five stars or "8/10". Stored as one number 1–10, so switching the scale breaks nothing. The "My rating" order appears.',
    why: 'The second half of the user\'s request ("maybe a personal rating list"). I recommend tiers: in the CYOA community tier lists are a native genre, shared on Reddit/Discord, and five levels are simpler than ten. Private – because we have no downvotes (decision 04.07), and a public "1/10" is a downvote under another name.',
    choice: { key: 'ratingScale', options: [['tiers', 'S–D tiers'], ['stars', '1–5 stars'], ['ten', '1–10']] },
  },
  {
    id: 'tierBoard', group: GROUPS[5], cost: 'M', phase: 2,
    title: '"Tier chart" view',
    sum: 'S/A/B/C/D/Unrated rows with covers; drag a cover into a row = rate it',
    what: 'The third view button (next to cards and list). Rows by rating level (stars – ★★★★★…★, 1–10 – "9–10", "7–8"…), "Unrated" at the bottom. On a PC – drag, on a phone – tap a cover, then a row. "Copy as text" in this view gives the tier list as text.',
    why: 'Rating one card at a time is dull; spreading 50 games over rows is five minutes people enjoy for its own sake (tiermaker). A finished tier list is something people share.',
  },
  {
    id: 'chartShare', group: GROUPS[5], cost: 'M', phase: 2,
    title: 'Share the chart: a picture and a public link',
    sum: 'a "Share chart" button in the tier chart: save or copy a PNG (covers by rows) + a public link mockup',
    what: 'A dialog: chart title, "Save picture" (a 1200-wide PNG: rows with colored labels and covers, cyoa.cafe caption), "Copy picture" (straight to the clipboard – paste into Discord), a "Public link" switch – only a link mockup in the lab. Unrated games do not get into the picture, notes never do.',
    why: 'You suggested making the chart public so people share it. The picture works without a new schema – tier lists are posted as pictures anyway. A public link needs schema (a public flag + read for everyone) and a decision about NSFW covers in other people\'s chats – later.',
  },
  {
    id: 'myOrder', group: GROUPS[5], cost: 'M', phase: 2,
    title: 'My order (personal top)',
    sum: 'the "My order" order: numbers on cards, drag, ⋮ → Move up / down / to top',
    what: 'The "My order" order: yellow numbers on cards, cards can be dragged, the ⋮ menu has "Move to top / up / down" for phones. One order for the whole shelf; in a folder or search the numbers stay shared.',
    why: 'For those who want not a tier but "my top 10" – the answer to "sort your own favorites" literally, by hand.',
    aside: 'Tiers and order are two independent tools. If only one stays – I would keep tiers (simpler, and people share them).',
  },
  {
    id: 'copyText', group: GROUPS[5], cost: 'S', phase: 0,
    title: 'Copy the list as text',
    sum: 'markdown for Reddit/Discord: a list, a numbered top or by rating; notes and links optional',
    what: 'A "Copy as text" button – a dialog with the text and List / Numbered / By rating, Notes, Links switches. Copies what is on screen now, with filters and order.',
    why: 'Public shelves are a separate big decision (privacy, moderation). Text can be shared right now and without schema: "my CYOA top" gets posted in chats and on Reddit all the time.',
  },
  {
    id: 'dragCards', group: GROUPS[6], cost: 'M', phase: 0,
    title: 'Live card drag',
    sum: 'pick up a card – neighbours move apart (in "My order"), a "Drop on: Want to play / folders" strip on top; on a phone – hold and drag',
    what: 'Mouse: press and pull. Finger: hold ~0.3 s (a quick swipe still scrolls). A small copy of the cover under the pointer. In "My order" the other cards smoothly move apart to make room; at the screen edge the page scrolls by itself. In any order a strip of targets appears on top: "Want to play" and all folders – drop on a folder = the game is in it, on "My notes" = a link in notes; folders and notes in the window are targets too. In the tier chart covers move between rows the same way – now from a phone too. Unticked – last round\'s browser drag (mouse only, no animation).',
    why: 'You asked for comfortable, dynamic dragging. Sorting into folders by a throw is faster than through ⋮ on every card, and the moving apart shows where it will land before you let go.',
    aside: 'Own code, no libraries: pointer events + FLIP animation. A click after a drag does not open the game.',
  },
  {
    id: 'settings', group: GROUPS[6], cost: 'S', phase: 0,
    title: 'Shelf settings (⚙)',
    sum: 'notes under cards, my marks in the catalog',
    what: 'A gear at the end of the row: whether to show notes under cards; "My marks on catalog cards" – marks on the home page. The "Liked games are in my Favorites" switch is gone (decided 11.12): liked games are always in favorites.',
    why: 'You asked for settings. And "likes not in favorites" would again change what the heart means – you said to remove it.',
    aside: 'No schema – in localStorage; account sync comes with the shelf collection.',
  },
  {
    id: 'wantBar', group: GROUPS[3], cost: 'S', phase: 1,
    title: '🔖 Want to play – a button in the home bar, next to ♥ (round 5)',
    sum: '♥ = what I liked, 🔖 = what I want to play; the All / Liked / Want to play pills leave the favorites row',
    what: 'Click a mark to include, exclude, then clear it. All active conditions apply together. The library icon shows all saved games.',
    why: 'You noticed: "Want to play" lived as a subsection of liked, though it is not a like. You press the heart – and see "All 46" with unliked games in it; and the "Liked" pill repeated the heart itself. Consequence: a game with a build but no like no longer gets into favorites – the build badge on the catalog card stays.',
    aside: 'The regular catalog still uses its single heart.',
  },
  {
    id: 'builtPill', group: GROUPS[2], cost: 'S', phase: 0,
    title: 'Build filter in the favorites row',
    sum: 'a toggle: pressed – only games with a build, released – all',
    what: 'An alternative Built button for the layout without the build filter in the main bar.',
    why: 'One control covers both directions without changing the width of the row.',
  },
  {
    id: 'noCounts', group: GROUPS[6], cost: 'S', phase: 0,
    title: 'No numbers on pills (round 5)',
    sum: 'numbers moved into the hover tooltip: "Built – 16 games"',
    what: 'The row\'s pills (shelves, Built, folders) have no counts; hover – a tooltip with the number. The folder window keeps numbers – it is a list there.',
    why: 'The home bar has no numbers anywhere; in the favorites row they only added noise and width.',
  },
  {
    id: 'rankOff', group: GROUPS[5], cost: 'S', phase: 2,
    title: 'My order without yellow numbers and without the hint line (round 5)',
    sum: 'the order is visible from the layout; the "drag cards" hint is in the ≡ button\'s tooltip',
    what: 'In "My order" cards have no yellow number circles, there is no "My order: drag cards…" line above the grid. The ≡ button\'s tooltip: "My order – drag cards to rearrange (on a phone hold a card, then drag)". The numbered list stays in "Copy as text".',
    why: 'You asked whether to drop the numbers and the text. There is no yellow anywhere else on the site, and the position is visible anyway; the hint is needed once – its place is a tooltip.',
  },
  {
    id: 'shareBtn', group: GROUPS[6], cost: 'S', phase: 0,
    title: 'One Share button (round 5)',
    sum: '⤴ in the row: "Copy as text" and "Tier chart as a picture" in one menu',
    what: 'Instead of the copy button and a separate "Share chart" above the tier chart – one ⤴. Menu: as text (Reddit, Discord) and as a tier chart picture (switches the view to the tier chart itself). If only one is available – opens it at once.',
    why: 'Both buttons are "share", just in different formats. One button instead of two in different places.',
  },
  {
    id: 'winFit', group: GROUPS[4], cost: 'S', phase: 1,
    title: 'Notes window: no own scrollbars for folders (round 5)',
    sum: 'shrink the window – notes shrink first; when it does not fit – folders become one row of chips',
    what: 'The folder list always has its full height, no separate scroll. A lower window takes height from notes (they have one thin scroll). When the folder list and a couple of note lines no longer fit – folders fold into one row of chips (color dot + name; click – open the folder, drop a card – put it in, "+" – new folder). Rename / delete – in a taller window.',
    why: 'Your screenshot: in a low window two scrollbars, "New folder" slid under the notes. The window should change its look in steps, like the static notebook, not get squashed.',
  },
  {
    id: 'winLine', group: GROUPS[4], cost: 'S', phase: 1,
    title: 'Folded window – one note input line (round 5)',
    sum: 'instead of the header – an "Add a note…" field: Enter appends a line to the notes, @ inserts a game link',
    what: '"–" in the header folds the window into one line: a handle on the left (drag), the input field, ⤢ expand on the right. Enter – the line goes to the end of the notes, the field clears. @ + letters – game suggestions, as in the notes themselves. Pull the window by the bottom or top edge below ~110px – it folds by itself; pull the line by its edge higher – it unfolds. The line\'s width can be pulled too.',
    why: 'You said: fully folded should show not the header but the input field – one bottom line. Like the static notebook\'s XS tier: the window takes almost no room, and a thought can be written down at once.',
  },
  {
    id: 'winDark', group: GROUPS[4], cost: 'S', phase: 0,
    title: 'Darker notes window (round 5)',
    sum: 'background #1c1c1c, field #141414, border #333 – the site\'s colors, not a grey calculator',
    what: 'The window in the site\'s colors (page #151515, menu #0b0b0b): background #1c1c1c, notes field #141414, border and header line #333 / #2a2a2a. Unticked – #333 / #262626, like the static notebook (which repeats the old CYOA Calc).',
    why: 'You asked whether to make it darker. #333 on a #151515 page is the lightest spot on screen, it pulls the eye from the covers. If you like it – the static notebook is worth darkening the same way, so the windows are one family.',
  },
  {
    id: 'builtBar', group: GROUPS[2], cost: 'S', phase: 0,
    title: '☑ Built – a third button in the home bar, after ♥ and 🔖 (round 6)',
    sum: '"games I made a build for" – a list of its own, liked or not; a divider before ♥',
    what: 'Every build appears in Played. By default a new build moves the game out of Want to play. Turn off Move to Played in settings to keep both. Bookmark again to replay.',
    why: 'You said: "show the games I made a build for" is a list of its own, not a subsection of liked: an unliked game may have a build too.',
  },
  {
    id: 'orderFolders', group: GROUPS[5], cost: 'M', phase: 2,
    title: '"My order" by folders: collapsible sections, drag between them (round 6)',
    sum: 'instead of an endless sheet – folder sections (▾ collapse), "Not in a folder" at the bottom; drag a card into another section – it moved into that folder',
    what: 'In "My order" the grid splits into sections: folders first in order, "Not in a folder" at the end (as in a file manager: folders on top, files after). Clicking a heading collapses the section (remembered). Inside a section cards drag as before – neighbours move apart. Drag into another section – while still in flight the card shows there, let go – it moved into that folder (in labels mode it leaves the folder it was dragged from, other labels stay). Drop on a heading (collapsed too) – to the start of that folder; on "Not in a folder" – out of all folders. An empty folder – a dashed frame "Empty – drag cards here". One shared order, the sections show it in pieces. When one folder is chosen or a meaning search runs – no sections, a plain list.',
    why: 'You said: "My order" is an endless sheet, it needs folders to shuffle between, better collapsible right there.',
    aside: 'Round 7: drop anywhere in a section – into a gap between cards, right of the last card in a row, under the last row, onto an empty folder as a whole. Empty space snaps to the nearest card (the row matters more than the column), under the last row – to the end of the folder. Esc while dragging – cancel.',
  },
  {
    id: 'secOrder', group: GROUPS[5], cost: 'S', phase: 2,
    title: 'Own order in every folder (round 7)',
    sum: 'every folder and "Not in a folder" has its own "My order"; a game in two folders has its own place in each',
    what: 'Move a card inside a folder – only that folder\'s order changes, the others stay. Moved into another folder – it lands where dropped (on the heading – first, in the empty space under the rows – last). Numbers (if yellow numbers are on) count within the folder. A folder not touched yet follows the old shared order – nothing gets shuffled. When one folder is chosen by a pill, the feed follows that folder\'s order. ⋮ → Move up / down / to top moves within its own section.',
    why: 'You said: "let\'s have a separate order in different folders right away" – with a shared order a game in two folders jumped in both at once.',
    aside: 'Storage: in the sandbox – orders[folder] = a list of ids. On prod – a position on the game–folder pair (or a list on the folder); PB schema only after your review.',
  },
  {
    id: 'secCopy', group: GROUPS[5], cost: 'S', phase: 2,
    title: 'Ctrl / Alt + drag – a copy of the card in another folder (round 7)',
    sum: 'as in a file manager: hold Ctrl (or Alt) and drag – the game stays in the old folder and appears in the new one; "+" on the ghost',
    what: 'A plain drag between sections is a move. With Ctrl or Alt (can be pressed mid-flight) – a copy: the original stays in place (does not fade), one more card of the same game appears in the new folder, with its own place (with "Own order in every folder"). Toast: "… – a copy in <folder> too". To remove a copy – ⋮ → untick the folder, or drag it to "Not in a folder" (that takes it out of all folders). Phones have no modifiers – there ⋮ → tick a second folder, which is the same. Only in "Labels" mode – "One folder" mode has no copies.',
    why: 'You said: "a way to duplicate a card if you want it in two folders".',
    aside: 'Ctrl – as in Windows Explorer, Alt (Option) – as in Finder and Photoshop. A copy is the same game with two labels, not a second instance: note, rating and like are shared.',
  },
];

// Variants still under discussion start unticked, also for a new visitor.
export const START_OFF: LibFlag[] = [];

export const PHASE: Record<LabNote['phase'], [string, string]> = {
  0: ['no schema', 'front only: the data is already there (games, builds, notebook_chunks)'],
  1: ['collection', 'needs a new library collection (+ folders); existing ones untouched'],
  2: ['later', 'on top of the collection, after the first feedback'],
};

export const INTRO = {
  title: 'Lab: shelf (Favorites 2.0)',
  how: 'Ticked – the new variant, unticked – as on the site now. Hover an item – its place lights up (where there is one). Click a title – what changes and why. Phase chip: "no schema" – front only; "collection" – needs a new library collection; "later" – on top of it.',
  sandbox: 'Sandbox: likes, bookmarks, notes, folders and ratings stay in this browser and never reach the site. "My likes" – your real likes and builds from the site (read only); "Demo" – the catalog\'s 60 most liked games with made-up dates, builds and notes.',
  plan: 'Plan, variants and phases: library-plan.md in the private wiki',
};

// Lab hints shown inside the screens.
export { LAB_TEXT } from './labText';
