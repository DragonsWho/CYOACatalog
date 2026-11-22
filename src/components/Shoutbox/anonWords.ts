// Word pool for random anon masks: "Adjective Noun" ("Sleepy Lantern", "Juicy Kobold").
// Why two words: the old pool was 86 single words, so two anons in one room shared a mask after ~11
// people (birthday paradox) — reported in General 2026-11-22.
// Rules: adjective ≤ 7 chars, noun ≤ 8 chars, so "Adj Noun" always fits shoutAnonMaskMax (16).
// Tone (author decision 2026-11-22): absurd combos are the point, and the site is mostly NSFW, so a
// lewd layer is welcome — but ecchi level, same line as the chat emoji: teasing, no explicit porn
// terms, no slurs. Nothing staff-like (shoutAnonMaskReserved in shoutbox_anon.go). No colour words
// that read as race ("Black", "White", "Brown", "Yellow"), no "Red" (red nick = moderator).
// Masks don't go through SHOUTBOX_WORD_FILTER (only message text does).

export const MASK_ADJECTIVES = [
  'Quiet', 'Sleepy', 'Misty', 'Silent', 'Brave', 'Gentle', 'Swift', 'Lucky', 'Clever', 'Witty',
  'Shy', 'Bold', 'Calm', 'Merry', 'Jolly', 'Lazy', 'Busy', 'Fuzzy', 'Fluffy', 'Tiny',
  'Little', 'Grumpy', 'Dusty', 'Rusty', 'Frosty', 'Snowy', 'Rainy', 'Stormy', 'Windy', 'Sunny',
  'Cloudy', 'Foggy', 'Mossy', 'Sandy', 'Stony', 'Velvet', 'Silver', 'Golden', 'Copper', 'Amber',
  'Azure', 'Cobalt', 'Violet', 'Indigo', 'Jade', 'Ivory', 'Coral', 'Lunar', 'Solar', 'Starry',
  'Cosmic', 'Astral', 'Arcane', 'Mystic', 'Hidden', 'Lost', 'Wild', 'Roaming', 'Curious', 'Patient',
  'Humble', 'Noble', 'Ancient', 'Elder', 'Young', 'Odd', 'Strange', 'Spooky', 'Cozy', 'Snug',
  'Plucky', 'Peppy', 'Zesty', 'Salty', 'Crispy', 'Toasty', 'Dapper', 'Fancy', 'Nimble', 'Agile',
  'Hasty', 'Idle', 'Dreamy', 'Wistful', 'Hopeful', 'Cheery', 'Sunlit', 'Moonlit', 'Polite', 'Proper',
  'Sneaky', 'Quirky', 'Wobbly', 'Bouncy', 'Sparkly',
  // Lewd layer (ecchi).
  'Wet', 'Hot', 'Juicy', 'Moist', 'Thicc', 'Lewd', 'Naughty', 'Frisky', 'Saucy', 'Spicy',
  'Steamy', 'Sultry', 'Flirty', 'Cheeky', 'Horny', 'Kinky', 'Thirsty', 'Needy', 'Bratty', 'Blushy',
  'Sweaty', 'Sticky', 'Lusty', 'Tipsy', 'Perky', 'Plump', 'Chubby', 'Smug', 'Pervy', 'Sinful',
  'Wicked', 'Unholy', 'Dirty', 'Feral', 'Clingy', 'Touchy', 'Squishy', 'Jiggly', 'Busty', 'Topless',
];

export const MASK_NOUNS = [
  // Animals (the old single-word pool plus more).
  'Fox', 'Crow', 'Owl', 'Lynx', 'Wolf', 'Hare', 'Bat', 'Toad', 'Moth', 'Stag',
  'Bear', 'Mole', 'Wren', 'Pike', 'Newt', 'Swan', 'Crab', 'Dove', 'Seal', 'Elk',
  'Vole', 'Kite', 'Carp', 'Finch', 'Otter', 'Ibis', 'Gecko', 'Heron', 'Shrew', 'Stoat',
  'Koi', 'Tanuki', 'Kitsune', 'Ferret', 'Raven', 'Magpie', 'Marten', 'Badger', 'Beaver', 'Weasel',
  'Puffin', 'Grebe', 'Egret', 'Osprey', 'Falcon', 'Viper', 'Skink', 'Axolotl', 'Cicada', 'Mantis',
  'Firefly', 'Urchin', 'Squid', 'Manta', 'Perch', 'Sparrow', 'Robin', 'Lark', 'Jay', 'Crane',
  'Stork', 'Plover', 'Quail', 'Mallard', 'Lemur', 'Panda', 'Koala', 'Bison', 'Moose', 'Yak',
  'Ibex', 'Gazelle', 'Tapir', 'Sloth', 'Possum', 'Raccoon', 'Hedgehog', 'Lizard', 'Turtle', 'Tortoise',
  'Salmon', 'Trout', 'Minnow', 'Walrus', 'Narwhal', 'Orca', 'Dolphin', 'Capybara', 'Mongoose', 'Pangolin',
  'Meerkat', 'Ocelot', 'Bobcat', 'Jackal', 'Hamster', 'Gerbil', 'Penguin', 'Pelican', 'Toucan', 'Parrot',
  // Japanese names (the old pool).
  'Yuki', 'Haru', 'Sora', 'Ren', 'Rin', 'Aoi', 'Kaze', 'Hoshi', 'Tsuki', 'Mizu',
  'Kumo', 'Yume', 'Nami', 'Kaede', 'Sakura', 'Momo', 'Kiri', 'Hana', 'Riku', 'Kai',
  'Akira', 'Hikari', 'Shiro', 'Kuro', 'Midori', 'Ao', 'Natsu', 'Fuyu', 'Aki', 'Hoshiko',
  // Fantasy folk.
  'Tengu', 'Kraken', 'Golem', 'Sprite', 'Pixie', 'Wisp', 'Kobold', 'Gnome', 'Wyrm', 'Drake',
  'Griffin', 'Phoenix', 'Basilisk', 'Hydra', 'Sphinx', 'Yeti', 'Dryad', 'Selkie', 'Kappa', 'Wyvern',
  // Sky, nature, small things.
  'Comet', 'Nova', 'Nebula', 'Quasar', 'Meteor', 'Ember', 'Thistle', 'Acorn', 'Pebble', 'Willow',
  'Fern', 'Moss', 'Cedar', 'Maple', 'Birch', 'Aspen', 'Clover', 'Lotus', 'Iris', 'Poppy',
  'Tulip', 'Juniper', 'Rune', 'Glyph', 'Quill', 'Scroll', 'Tome', 'Candle', 'Kettle', 'Teapot',
  'Mitten', 'Button', 'Thimble', 'Compass', 'Anchor', 'Lantern', 'Bell', 'Domino', 'Marble', 'Teacup',
  'Biscuit', 'Dumpling', 'Mochi', 'Dango', 'Noodle', 'Pudding', 'Waffle', 'Pretzel', 'Pancake', 'Crumpet',
  // Lewd layer (ecchi).
  'Succubus', 'Incubus', 'Bunny', 'Catgirl', 'Foxgirl', 'Maid', 'Butler', 'Tentacle', 'Femboy', 'Waifu',
  'Husbando', 'Tsundere', 'Yandere', 'Senpai', 'Kouhai', 'Simp', 'Gremlin', 'Goblin', 'Degen', 'Pervert',
  'Bimbo', 'Himbo', 'Oppai', 'Thighs', 'Booty', 'Peach', 'Eggplant', 'Melons', 'Banana', 'Pickle',
  'Cherry', 'Cupcake', 'Lollipop', 'Pillow', 'Daki', 'Bikini', 'Corset', 'Garter', 'Collar', 'Leash',
  'Pantsu', 'Lingerie', 'Handcuff', 'Whip', 'Cumulus', 'Hotdog', 'Sugar', 'Honey', 'Mistress', 'Harem',
];
