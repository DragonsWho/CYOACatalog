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

export const GROUPS = [
  'Where it lives and how it looks',
  'Finding your games',
  'Build marks',
  'Want to play',
  'Folders and notes',
  'Own rating and order',
  'View and settings',
];

export const NOTES: LabNote[] = [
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
    title: 'Small cards – one button (decided 11.12)',
    sum: 'cards are catalog-sized by default; the "Small cards" button – smaller and more per row',
    what: 'A view switch in the favorites row: "Cards" (as in the catalog: 5 per row on wide screens, tags and description visible) · "Small cards" (8 per row on wide, 5 on a laptop, 2 on a phone; cover and title, no description – marks, rating and note under the card stay) · "Tier chart". The choice is remembered. Last round\'s slider is gone.',
    why: 'You said: instead of a slider – just cards / small cards, one button. Two sizes cover both cases (look closely / take it all in), and an 8-step slider is one setting too many.',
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
    sum: 'Newest in catalog / Date added / Last build / Title / Most liked / Release date, ↑↓ reverse, month headings',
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
    title: 'Shelf filters: All · Liked · Want to play · Built · No build yet',
    sum: 'buttons with counts in the home bar style; "Built" and "No build yet" – from the builds registry',
    what: 'Under the home bar – a group of buttons looking like Month / Year / All: All, Liked, Want to play (if the bookmark is on), Built (has a build), No build yet (liked, but no build – "should build it"). Folders – the next group (when they are not in the "Folders & notes" window), "+" – a new folder.',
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
    what: 'Under the card "+ Note" (faint, brighter on hover). Click – a field; saved by clicking away or Ctrl+Enter, Esc – cancel. A finished note – two lines with a bar on the left. Up to 2000 characters, found by the "Title" field (search over notes).',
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
    what: 'In the home bar right after the heart – a bookmark. Press ♥ – the catalog shows liked games; press 🔖 – those put aside "for later". The buttons are exclusive (?liked=1 or ?want=1 in the URL). In 🔖 played games (with a build) go down into an "Already built" group. The bar\'s width does not change on press: the bookmark is always there, like the heart. Unticked – as in round 4: one ♥ and All / Liked / Want to play pills under the bar.',
    why: 'You noticed: "Want to play" lived as a subsection of liked, though it is not a like. You press the heart – and see "All 46" with unliked games in it; and the "Liked" pill repeated the heart itself. Consequence: a game with a build but no like no longer gets into favorites – the build badge on the catalog card stays.',
    aside: 'A change in the real FeedModeControls – the optional wantTip prop: without it the bar is the same as on the site.',
  },
  {
    id: 'builtPill', group: GROUPS[2], cost: 'S', phase: 0,
    title: 'One "Built" pill instead of "Built / No build yet" (round 5)',
    sum: 'a toggle: pressed – only games with a build, released – all',
    what: 'One "☑ Built" button in the favorites row (?built=1 in the URL). Works on top of folders and search fields. Not in 🔖 mode – played games are already gathered at the bottom there.',
    why: 'Two pills split the same set in half. The "for later" list is now 🔖, so "No build yet" is not needed separately.',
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
    what: 'In the home bar after the bookmark – ☑. Press it – the catalog shows all games with your build (interactive and static), whether you liked them or not. The three buttons ♥ / 🔖 / ☑ are exclusive (?liked=1 / ?want=1 / ?built=1), a second click – back to the catalog. At rest it orders by the last build, split by month. There is now a divider before ♥, as between the bar\'s other groups. The "Built" pill leaves the favorites row with this flag.',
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
export const START_OFF: LibFlag[] = ['myOrder'];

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
export const LAB_TEXT = {
  pickGame: 'Lab – sample game:',
  homeFields: 'Lab: the search fields are a copy of the home fields, the bar is the real home bar. Press ♥ on the right – the catalog becomes your favorites, and the fields and bar will search and order over them.',
  publicMock: 'Lab: mockup only – no link yet (needs schema, later).',
  gameHint: 'Lab: the heart and bookmark here work only in the sandbox – nothing reaches the site.\nThe bookmark style is switched in the panel, item "Want to play" bookmark on the game page → Icon / ▾ at the heart / Text button.',
  catalogOn: 'Lab: the home page with personal marks. A few games from your shelf are mixed into the feed so the marks have something to show. Hover a card – a bookmark appears.',
  catalogOff: 'Lab: the home page as now – the only personal thing is the build badge. Turn on "My marks on catalog cards".',
};
