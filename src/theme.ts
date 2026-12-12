/** Per-class colour identity: UI accent, the two nebula tints behind the tree, and how its dust drifts. */
export interface ClassTheme {
  accent: string;
  tintA: [number, number, number];
  tintB: [number, number, number];
  /** Which way the dust behind the tree drifts, in pixels a second: x to the right, y downward. */
  drift: [number, number];
  blurb: string;
}

export const NEUTRAL: ClassTheme = {
  accent: '#e9c46a',
  tintA: [0.1, 0.16, 0.4],
  tintB: [0.3, 0.1, 0.3],
  drift: [1, -1],
  blurb: '',
};

// Dust: embers rise for strength, a wind blows for dexterity, and intelligence lets it hang or sink.
export const CLASS_THEMES: Record<string, ClassTheme> = {
  Warrior: { accent: '#ff8a4c', tintA: [0.42, 0.12, 0.05], tintB: [0.3, 0.2, 0.08], drift: [0.5, -3], blurb: 'Strength. Slams, armour and unstoppable force.' },
  Marauder: { accent: '#ff6b4a', tintA: [0.45, 0.08, 0.05], tintB: [0.28, 0.14, 0.06], drift: [-1, -4], blurb: 'Strength. Raw fury and fire.' },
  Witch: { accent: '#c58cff', tintA: [0.26, 0.08, 0.42], tintB: [0.34, 0.05, 0.14], drift: [-0.5, 1], blurb: 'Intelligence. Minions, chaos and the dead.' },
  Sorceress: { accent: '#6fb8ff', tintA: [0.06, 0.2, 0.5], tintB: [0.22, 0.1, 0.42], drift: [1, -1], blurb: 'Intelligence. Elemental spellcraft.' },
  Ranger: { accent: '#8fe07a', tintA: [0.06, 0.32, 0.14], tintB: [0.22, 0.26, 0.06], drift: [4, -0.5], blurb: 'Dexterity. Bows, speed and precision.' },
  Huntress: { accent: '#5fe0c0', tintA: [0.04, 0.32, 0.28], tintB: [0.26, 0.2, 0.06], drift: [3.5, 0.5], blurb: 'Dexterity. Spears, parries and the hunt.' },
  Mercenary: { accent: '#f0b45a', tintA: [0.34, 0.2, 0.06], tintB: [0.08, 0.2, 0.24], drift: [2.5, -2], blurb: 'Strength and Dexterity. Crossbows and grenades.' },
  Duelist: { accent: '#f2c84b', tintA: [0.36, 0.22, 0.05], tintB: [0.3, 0.08, 0.08], drift: [3, -2], blurb: 'Strength and Dexterity. Blade and showmanship.' },
  Monk: { accent: '#7fd8ff', tintA: [0.05, 0.26, 0.4], tintB: [0.12, 0.3, 0.26], drift: [-2, -1], blurb: 'Dexterity and Intelligence. Staves, storms and stillness.' },
  Shadow: { accent: '#8f9bff', tintA: [0.12, 0.12, 0.46], tintB: [0.05, 0.24, 0.26], drift: [-2, 1], blurb: 'Dexterity and Intelligence. Traps, poison and the knife.' },
  Druid: { accent: '#b6d96a', tintA: [0.16, 0.3, 0.06], tintB: [0.32, 0.18, 0.05], drift: [1, -2], blurb: 'Strength and Intelligence. Shapeshifting and primal magic.' },
  Templar: { accent: '#ffe08a', tintA: [0.36, 0.28, 0.08], tintB: [0.14, 0.14, 0.4], drift: [0.5, -2.5], blurb: 'Strength and Intelligence. Faith and lightning.' },
};

export const themeFor = (className: string | null | undefined): ClassTheme => (className && CLASS_THEMES[className]) || NEUTRAL;
