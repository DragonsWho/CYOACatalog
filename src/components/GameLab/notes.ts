// Texts of the game page lab (/game-lab): one note per flag for the author (what changes and why). "You" = the site owner.

import type { GlFlag } from './flags';

export interface GlNote { id: GlFlag; group: string; title: string; what: string; why: string; off?: boolean }

export const GL_GROUPS = ['Slicing', 'Text and translation', 'Reading bar', 'Card suggestions', 'Phone', 'Cards (markup)', 'Notebook: notes'];

export const GL_NOTES: GlNote[] = [
  {
    id: 'mdLine', group: GL_GROUPS[6], title: 'A card is in [brackets], the rest is a note (markdown)',
    what: '"[Telepathy] 20p for the lore" – a card; "[Human]" – a free one; "[Level 2 Magic] x3 10p" – brackets close the name, digits in it do not confuse. Everything else is a note, as is, without "!" and without "free choice"; in the build and in the dot\'s popup it renders as markdown (bold, italic, strikethrough, lists, links, code). Commands stay: ## section, d20, +20p / =12p. Not a card: a link [text](url) and a checkbox [ ] / [x]. Name suggestions – only after "[". The "[ ]" button above the keyboard wraps the typed name (on a card – removes the brackets). Copy and post – as markdown: a note as its own paragraph, lines right under a card continue its comment; "Load" reads it back.',
    why: 'Player feedback 26.11: "give us a simple notebook". Yours: I click on the game, write notes, fix a number in the text – markdown for builds. "_Name_" clashed with markdown italics → brackets (Reddit and Discord show them as is).',
  },
  {
    id: 'notePins', group: GL_GROUPS[6], title: 'Notes as dots on the game',
    what: 'Every note is a dot on the page where it was written (at the left edge, on the reading line). Mouse hover – the whole note; tap – the same with "Edit" / "Remove"; drag – moves it (on a phone too, the game does not scroll meanwhile). A card comment is a dot in the top right corner of its frame and moves with the card. A new note lands in the screen center (on a zoomed page – the center of the visible part). Default – red, medium size (the former large; there is an even larger one), "Aura" glow: several soft layers rotate, the edge flows smoothly, no gap at the dot, dark and light sparks + a light dark halo – visible on white too. Default glow color – "Game\'s cards": the color of this game\'s card frames (chosen by players during markup, for contrast), blue without one; the card frame of the "eye" pulses in the same color. ⚙ → "Note dots": size, dot color, glow color – for all games or only this one; "Glow" – Aura, Swirl, Corona, Comet, Plasma, Pulse, None. Round 4: the default is not Aura but "Ping" – a still dot with a contrast ring (white + a thin dark outside + shadow), a wave spreads when the dot comes on screen, and rarely by itself (every ~14 s, each dot on its own time); nothing moves between waves – 60 fps even with 60 dots without a GPU. Aura and Still stay for comparison. Ping and Aura sliders – the /dot-lab page (also "Copy the numbers" there – send them, I will make them the default for everyone); an open game tab changes live. The eye in the build: for a note – the dot pulses 2 times + a faint echo; for a card – its frame lights up, also 2 + echo (instead of a full-width bar). In Fix cards mode the dots hide.',
    why: 'Feedback 26.11: "the place of a note is unclear and does not change after adding". Yours: a dot that can be dragged, the note pops up on hover – so a build still reads half a year later.',
  },
  {
    id: 'noteMulti', group: GL_GROUPS[6], title: 'Multi-line notes',
    what: 'The field grows up to 6 lines, then scrolls. PC: Enter – add, Shift+Enter – new line. Phone: in a note Enter – new line, the Add button saves; in a card line Enter – add. In the build the note is shown whole, with its lines (no clipping). A card comment can be multi-line too.',
    why: 'Yours: people get carried away and write long – that should be encouraged. Feedback 26.11: "no long notes".',
  },
  {
    id: 'onceIntro', group: GL_GROUPS[6], title: 'One-time mini intro',
    what: 'Once per browser (not per game), after the first entry – three lines at the top of the build: tap a card, a note = just text with a dot, edit by tapping a line. "Got it" – never shown again. Reset in the lab: localStorage nb2.intro.',
    why: 'Yours: one-time hints – yes, but not for every game; once instead of a mini tour. No "?" button in the cramped header for now.',
  },
  {
    id: 'buildTools', group: GL_GROUPS[6], title: 'Select several, folder sections',
    what: 'Above the build – "☑" (search in the build was removed 26.11 after your feedback: what is needed is search in the game\'s text – it is in "Go to"). "☑": selection mode – lines get checkboxes, tapping a line marks it, tapping a section heading – the whole section (even folded), "All" – everything. Remove N – deletes, Undo in the toast. Section – move the marked into a section: an existing one, "New section…" or "Out of sections". Sections = folders: the heading folds on tap (arrow), a folded one shows the number of entries and their sum; folding is remembered for this build in this browser. Copy and post carry sections as ## headings. Rolls and Adjustments cannot be moved (only deleted).',
    why: 'A player\'s feedback 26.11: no folders for choice collections, no bulk delete, no search except Ctrl+F. A folder = a section that already exists in the format (## Perks): not a new entity, but a visible way to use it.',
  },
  {
    id: 'bundlePages', group: GL_GROUPS[0], title: 'Fast pages from the bundle',
    what: 'Pages are drawn from the v2 slicing: lossless copies ≤1920 wide (long ones cut into pieces), only what is near the screen loads; all page sizes are known at once from the manifest.',
    why: 'Originals of 2560×16000 are ~160 MB in memory per page, the phone crashes. Unticked – the original files, as in the beta.',
  },
  {
    id: 'textLayer', group: GL_GROUPS[1], title: 'Invisible text layer',
    what: 'Invisible OCR text lies over the picture: Ctrl+F finds the game\'s words, text can be selected and copied.',
    why: 'Find a card by name in a long game; copy the name into the notebook.',
  },
  {
    id: 'overlay', group: GL_GROUPS[1], title: 'Translation overlay',
    what: 'The language picked in the reading bar is drawn over the original: a backing in the background color, text in the original\'s color, font size per line.',
    why: 'The main feature: play static games in your own language. Unticked, picking a language changes nothing.',
  },
  {
    id: 'peek', group: GL_GROUPS[1], title: 'Hover – the original',
    what: 'On a PC hovering a translation block shows the original under it.',
    why: 'Check the translation against the original without switching the whole language. On a phone – the "Original" button (hold).',
  },
  {
    id: 'autoLang', group: GL_GROUPS[1], title: '"Available in your language" banner',
    what: 'If the browser language is among the translations – above the game "This game is available in … [Switch]".',
    why: 'A person may miss the switch; it also measures demand for languages.',
  },
  {
    id: 'panelTop', group: GL_GROUPS[2], title: 'Bar above the game',
    what: 'Above the pages: language, "Original" (hold – the original), Fast pages / Original files, Download (originals as files).',
    why: 'Everything in sight at the start of the game. The floating pill was removed 06.11 by the author\'s decision: duplicates and distracts.',
  },
  {
    id: 'ocrSugg', group: GL_GROUPS[3], title: 'Name suggestions from OCR',
    what: 'While typing a notebook line – card names with prices from the game\'s recognized text (by word start, the whole game). Tab takes the first.',
    why: 'No typing long names and prices by hand. Was in /notebook-lab2, now on the game page.',
  },
  {
    id: 'screenSugg', group: GL_GROUPS[3], title: 'What is on screen comes first',
    what: 'Open a line – chips with the cards on screen right now appear at once (closest to the reading line first); while typing, matches from the screen go first. Recomputed on scroll.',
    why: 'A player reads a card and wants to note it – it is the first suggestion, nothing to type.',
  },
  {
    id: 'tabHint', group: GL_GROUPS[3], title: 'Tab label on a PC',
    what: 'The first suggestion has a "Tab" label. Tab on an empty line takes the nearest card on screen.',
    why: 'So the shortcut is learned without help pages.',
  },
  {
    id: 'aiNames', group: GL_GROUPS[3], title: 'Names and prices by meaning (Sonnet)',
    what: 'Suggestions take names and prices from the bundle\'s names layer: Sonnet reads the text of every card frame once and says "choice / section / plain text", the exact name and prices (card_names.py, ~4–6k tokens per game). The name must appear verbatim in the card text, otherwise it is dropped. Where there is no layer – the old heuristic (first line by typography).',
    why: 'Author 06.11: Shapeshifting and Canteen had no suggestion, and "ca" offered the whole card – OCR glued the name to the description. A heuristic will not catch everything; a general solution is needed. The model also tells sections apart (LINEAGE, DECAY) – useful for notebook chapters and interactivization.',
  },
];

// phone: moved from /notebook-lab2 (solved there, had not been carried to the game page beta)
GL_NOTES.push(
  {
    id: 'ownZoom', group: GL_GROUPS[4], title: 'Own game zoom (as in lab2)',
    what: 'On a phone the whole game page lives in its own full-screen scroller; the browser page does not zoom. Pinch and double tap (2.5× / back) are done by code, "2.5× · fit" in the top right.',
    why: 'With browser zoom the points bar lags behind the screen (the compositor moves the page, the script catches up a frame later), and Chrome\'s double tap does not zoom mobile sites. /notebook-lab2 had solved it already, it was not carried to the beta.',
  },
  {
    id: 'barCenter', group: GL_GROUPS[4], title: 'Points in the screen center',
    what: 'The points on the bottom bar sit in the screen center, not in the center of the space between buttons; when they do not fit – they shift as much as needed.',
    why: 'The ✎ and dice buttons on the left, empty on the right – the points drifted right because of that (author, 06.11).',
  },
  {
    id: 'chatLock', group: GL_GROUPS[4], title: '"Chat swipe" button in the bar above the game',
    what: 'On touch screens the bar above the game has a "Chat swipe" button: off = an edge swipe does not slide out the chat on game pages (the same setting as "Off in games" in the profile, on this device). Plus, unticked too: while the game is zoomed by its own zoom, a sideways move never opens the chat.',
    why: 'Author 06.11: scrolling the page, swiped a bit sideways – the chat came out. The setting existed but was hidden in the profile.',
  },
  {
    id: 'zoomCenter', group: GL_GROUPS[4], title: 'Zoom from the center',
    what: 'A zoomed game grows both ways from the column center, and the header/description/comments stand in the middle of the same width.',
    why: 'The game used to grow only to the right while the header and comments stayed at the left edge – going up/down while zoomed you hit an empty dark screen (author 06.11).',
  },
  {
    id: 'edgeSnap', group: GL_GROUPS[4], off: true, title: 'Left the game – the screen moves to the content by itself (lazy)',
    what: 'When zoomed: if you scrolled up/down so far that no game pages are visible (header or comments), the screen smoothly slides sideways to that content.',
    why: 'So you do not search for the description/comments blindly along the horizontal. Author: "crawls lazily" – hit the end, thought, crawled. Replaced by edgeArc.',
  },
  {
    id: 'edgeArc', group: GL_GROUPS[4], title: 'In an arc: the move to the content together with the swipe',
    what: 'When zoomed the horizontal offset is tied to vertical scroll: as soon as the game leaves the screen, the header/comments start sliding to the center and are centered by the top (bottom). It rides the same inertia as the swipe itself and is drawn by the browser together with scroll (a scroll-driven animation, screen frame rate). At rest the offset is written into the scroll – back to the game right in the center.',
    why: 'Author 06.11: "a dashing swipe up – and when the flicker ends, it is already centered, in an arc".',
  },
  {
    id: 'edgeSticky', group: GL_GROUPS[4], title: 'Header and comments stick to the screen (instead of the arc)',
    what: 'When zoomed everything except the game itself (header, description, reading bar, similar games, comments) stays on screen as without zoom: screen width, sticks to the edges on any sideways move. The game moves as usual. Done by the browser together with scroll (position: sticky), no script during the swipe. With this flag the arc (edgeArc) is off.',
    why: 'Phone recording 06.11: a slightly diagonal swipe gives scroll sideways inertia (482px per flight), and the arc moved the column only by vertical scroll – the column was carried half a screen away; besides, the arc offset widened the scroll area, and at the right edge the finger "caught up" with the column (stumbling). The left side is perfect because a thumb moving right hits the left edge.',
  },
  {
    id: 'barHold', group: GL_GROUPS[4], title: 'Chapter bar: a swipe from it = scroll',
    what: 'On a phone a quick swipe starting on the chapter bar at the right edge (20px touch zone) scrolls the page like anywhere else; "press, hold ~0.2 s and move" – drags the bar; tap – go to the chapter.',
    why: 'A thumb swipe at the right edge landed on the bar: the page did not scroll ("stumbles") or jumped to where the finger pointed on the bar ("bounces half a screen") – author 06.11, worse on the right than on the left.',
  },
  {
    id: 'arcLog', group: GL_GROUPS[4], title: 'Scroll recording for Claude (flight recorder)',
    what: 'While on: every scroll frame (position, column offset, sizes), touches, arc and zoom decisions go to a file on the dev server. The red "● mark" button in the top left – tap right after a glitch to find the moment in the log.',
    why: 'The right-side glitch on a phone cannot be caught headless – a recording from a real finger is needed. Turn it off after the session.',
  },
);

// cards: tap a recognized card → notebook, players fix the markup (spec: static-markup-spec.md in the private wiki).
// A demo without a server: edits live only in this browser (localStorage mk.ops.<game>), votes are pretend.
GL_NOTES.push(
  {
    id: 'cards', group: GL_GROUPS[5], title: 'Cards on the page (tap → notebook)',
    what: 'A layer of recognized cards lies over the bundle pages (v3: frame, name, prices, requirements). Tap a card = take it: a notebook line with the price (missing currencies are created with a start of 0). A second tap = give it back, points return. A card that can be taken several times gets a "− ×N +" counter after the first tap. Long press / right click – the card window: rules with links to other cards, "Fix". Two modes: Play (player) and Fix cards (markup) – a switch in the bar above the game, in the notebook header and in its ⚙. In markup mode every card has a plate on top: name, price, requirements as the machine understood them.',
    why: 'The main idea of 13.11: play static games by taps, like interactive ones, and players fix the auto markup\'s mistakes themselves. Needs "Fast pages from the bundle" on. Under the cards the page text cannot be selected with the mouse (the layer is on top) – that is the price, we will see.',
  },
  {
    id: 'ptsFloat', group: GL_GROUPS[5], title: 'Numbers fly up over the points ("+12", "−5")',
    what: 'Took or gave back a card – a number pops up over the counter of the currency that changed: green with a plus or red with a minus, like damage in an MMO. Quick taps give a series of numbers. Where to show them the player decides in "Cards look": while the build list is not on screen (the strip on a phone, a folded window) – yes by default; when the list is open – no by default, the new line is visible there anyway. Both checkboxes can be unticked. No numbers and no visible list – the old toast with Undo.',
    why: 'The author\'s request 13.11: see at once how much was spent and from which currency. Clarified the same day: with the notebook open the numbers are extra, and on a phone they must be switchable. This lab flag is the master switch: without it there are no numbers anywhere.',
  },
  {
    id: 'mkCredits', group: GL_GROUPS[5], title: '"Card markup by …" credits on the game page',
    what: 'Under the "by author" line – who marked up the game\'s cards: up to three names with the most accepted edits and "and N more"; on hover – all names and counts. Comes from /markup/credits (edge cache 10 min). No accepted edits yet – no line. Guests are not named.',
    why: 'Spec §8.4, §9: thanks to markup contributors – on the game\'s catalog page, not inside the game. Publicly visible, hence behind a flag.',
  },
  {
    id: 'cardDtap', group: GL_GROUPS[5], title: 'Double tap = zoom, not a card (phone)',
    what: 'With the own zoom on a phone a tap on a card waits 0.34 s: if a second tap comes nearby – it is a zoom, the card is not taken; the card frame lights up at once though.',
    why: 'Otherwise a double tap both zooms and takes the card. The price – a third of a second delay on taking on a phone. Without the own zoom (PC, ownZoom unticked) there is no delay.',
  },
  {
    id: 'cardFixAsk', group: GL_GROUPS[5], title: 'Fixed a line in the notebook → "fix the card for everyone?"',
    what: 'If a line taken by a tap was edited in the notebook (another price or name) – an offer at the bottom: "Fix the card for everyone?" / "Only my build". Disappears by itself after 14 s.',
    why: 'The cheapest source of edits: the person already fixed the mistake for themselves. But a discount or a house rule is not a mistake, so we ask instead of sending silently.',
  },
  {
    id: 'fixChips', group: GL_GROUPS[5], title: 'Suggestion chips in the fix sheet',
    what: 'In "Fix this card" the name and prices need not be typed: chips from the text inside the card frame (OCR lines, numbers with units), units – from the notebook\'s currencies.',
    why: 'Typing a card name on a phone is a pain; most often the right variant is already written on the card.',
  },
  {
    id: 'grpSwap', group: GL_GROUPS[5], title: '"One of" group: a new pick replaces the old one',
    what: 'A card group has a rule: "one of them", "at most N" or "any number" (also "at least N", first N free, its own points pool). If the group is "one of them" and one of its cards is already taken, tapping another gives back the first and takes the new one – in one action, points are recounted. A group with limit N is full – tapping an extra card asks first (or takes, or does not take – the "Cards that do not fit" setting in "Cards look"); over the limit – a red badge on the taken ones.',
    why: 'The author\'s remark 13.11: there were no group mechanics at all. Ported from the Brew engine (max_choices = 1 – radio buttons). Unticked, tapping a second card simply takes it too – the notebook stays the main thing.',
  },
  {
    id: 'rePrice', group: GL_GROUPS[5], title: 'Prices in the build recount by themselves',
    what: 'Lines taken by a tap follow the markup and the build: took a card that discounts an already taken one – that line\'s price changes at once, points return; gave it back – the price goes back. The same when someone fixed a card\'s price, moved it to another group, or a free pick was freed (the free ones are the first by taking order). Untouched: lines typed by hand and lines where the player changed the price or comment. A recount goes into the notebook log as a normal edit marked x.auto.',
    why: 'The author\'s question 13.11: "is there anything fundamentally hard that prevents recounting discounts?" – no, nothing. Before, a discount was counted only at the moment of the tap. Unticked – as before: the price is fixed when taken.',
  },
  {
    id: 'cardStyles', group: GL_GROUPS[5], title: 'Card look library (from Brew) + fine-tuning',
    what: 'In "Cards look" instead of three "Picked cards" variants – a gallery: 20 styles of a taken card and 16 styles of an unavailable one (stripes, cross, grid, blur, b/w…), each with "Fine-tune": line color, width, line style, fill, outer and inner glow, corners, pattern, effect for the picture under the card. Sliders, not CSS. "Game\'s look" – the game\'s default look; "Suggest for this game" sends your look to everyone as an edit (voted on, like the game\'s color). The "Check mark" checkbox is separate.',
    why: 'The author\'s decision 25.11: the Brew library and fine-tuning inside the app; a taken card was not visible on a light background. Unticked – the three old variants.',
  },
  {
    id: 'cardShapes', group: GL_GROUPS[5], title: 'Cards of any shape',
    what: 'In the frame editor – a "Shape" button: a click inside the frame places a polygon corner, points are dragged by mouse/finger, right click / double tap removes a point, "Plain" returns the rectangle. In the game such a card is pressed and highlighted only inside its shape. The "shape" edit goes to everyone, like a frame.',
    why: 'The author\'s decision 25.11: port from Brew (shapePoints + clip-path there). Round medallions, diamonds, slanted plates.',
  },
  {
    id: 'unitCheck', group: GL_GROUPS[5], title: 'Fix sheet: the game\'s currencies, "did you mean", a yes for a new one',
    what: 'In "Fix this card" the unit chips are the game\'s currencies as the game writes them (prices, upgrades, rules, the starting budget), up to 8. A unit that differs only by case or a plural "s" is saved in the game\'s spelling ("points" → "Points"). A unit the game does not have gets a line "“Pionts” is new to this game – did you mean Points?" (near spellings only, a tap replaces it on the whole sheet) and Save asks once: "Add a new currency? This game has: … Not a typo?" – yes saves it, no moderator needed. Nothing looser than case and plural is merged by itself: "points X" and "points Z" stay two currencies.',
    why: 'CafeAgent 15.12 (part 4): one currency split by spelling ("points", "Points", "p"); the author wants players to add new currencies themselves, but with a "not a typo?" check. Unticked: up to 5 chips in lower case, any unit saved as typed (the server still fixes case and plural).',
  },
  {
    id: 'altPrice', group: GL_GROUPS[5], title: 'A card with two prices: the player picks which to pay',
    what: 'A card the markup gives an "or pay" price ("+2 Coins | +2 Gems", "5 CP or 10 GP") is taken with its own price; once taken it has a small ⇄ pill at the bottom left that shows what it is paid with now – a tap pays with the next price. Discounts and free picks still apply; the choice stays when prices recount.',
    why: 'CafeAgent 15.12 (part 4): such prices could not be written. The author accepted the engine changes. Unticked: the card is always paid with its own price, the other one is only written in its rules.',
  },
  {
    id: 'grpLeft', group: GL_GROUPS[5], title: 'Picks left at the group heading',
    what: 'In play mode a group heading with a limit has a small "1/3" plate; group full – a check mark, over the limit – red.',
    why: 'The author\'s decision 25.11 (from Brew: budget badges). Now the limit is visible only in edit mode and in the rules badge (off by default).',
  },
  {
    id: 'frameNav', group: GL_GROUPS[5], title: 'Navigator in the frame editor (PC)',
    what: 'In the frame editor\'s right panel – a thumbnail of the whole page: card frames, the selected one highlighted, a red rectangle – what is on screen now. Clicking the thumbnail or dragging the rectangle moves the view. Next to it – the zoom in percent (click – 100 %).',
    why: 'The author\'s request 13.11: like Photoshop\'s Navigator – pages are long (up to 8500 px), without it you do not know where you are. Not shown on a phone: no room, and two fingers move the view.',
  },
  {
    id: 'frameTools', group: GL_GROUPS[5], title: 'Toolbar in the frame editor',
    what: 'In the frame editor a bottom toolbar "like in drawing apps": Move / Grow / Shrink, step ×10, arrows with auto-repeat, zoom, next/previous card. On a PC – Brew hotkeys (arrows, Shift ×10, E – mode, Q – duplicate, R/T – cut, F – zoom, Tab – next, Z+drag – new). The page moves as in drawing apps: middle button, Space + drag, the "hand" tool (H), two fingers; wheel – zoom; the mouse drags the card it pressed on; Alt + drag – a copy; Ctrl+0 – the whole page.',
    why: 'A finger cannot hit a corner precisely – fitting pixel by pixel with arrows. Unticked – only the simple way: drag the frame and handles with a finger.',
  },
);

export const GL_INTRO = 'A copy of the game page with the beta notebook + the static v2 bundle (slicing, text, translation) + card suggestions. No ticks = as the beta on the site.';

export const GL_TXT = {
  lab: 'Lab', now: 'As now', all: 'All new', game: 'Game', why: 'Why', noBundle: 'This game has no bundle – the lab works as the beta.',
};

// games with locally built bundles (data/static_bundles/<id>, ./lab serves them instead of R2)
export const GL_GAMES: { id: string; title: string; note: string }[] = [
  { id: 'z2ic0nkvandmyvm', title: 'Exploring the Endless Dusk', note: '2 pages, 9 languages (Claude)' },
  { id: 'muwjpv5itjmsknl', title: 'A New Elemental', note: '4 pages, ru + ko (Sonnet direct)' },
  { id: '754xhuj4u0qqccq', title: 'Scion', note: '3 pages, ru + ko (Sonnet direct)' },
  { id: 'pvuk8isj7shcpgz', title: 'Rick and Morty', note: '3 pages, cards v3 (simple: prices, few rules)' },
  { id: 'ukggn3q5cqnt13p', title: 'Exiles', note: '5 pages, cards v3 (many requires / excludes)' },
  { id: 'adsb53ialftgrgh', title: 'To A New Dawn', note: '4 pages, cards v3' },
];
