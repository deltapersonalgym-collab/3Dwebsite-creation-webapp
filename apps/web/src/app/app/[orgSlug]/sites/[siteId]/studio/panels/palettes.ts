import type { Theme } from '@mirai/site-schema';

/** Color sets that read well as they are. A test checks the contrast of each. */
export const PALETTES: Theme['colors'][] = [
  // Paper and ink
  {
    primary: '#111111',
    secondary: '#6b6b6b',
    background: '#ffffff',
    surface: '#f3f3f1',
    text: '#111111',
    mutedText: '#5f5f5f',
  },
  // Black room
  {
    primary: '#ffffff',
    secondary: '#8f8f94',
    background: '#0a0a0b',
    surface: '#161618',
    text: '#f4f4f4',
    mutedText: '#a3a3a8',
  },
  // Cobalt on cool white
  {
    primary: '#1746d1',
    secondary: '#0b1f4b',
    background: '#ffffff',
    surface: '#eff2f7',
    text: '#0d1526',
    mutedText: '#566178',
  },
  // Pine and stone
  {
    primary: '#1f4d3a',
    secondary: '#8a6f3f',
    background: '#fbfbf9',
    surface: '#e9ebe4',
    text: '#17211c',
    mutedText: '#566059',
  },
  // Brick on plaster
  {
    primary: '#a63a22',
    secondary: '#3b2f2a',
    background: '#fdfcfb',
    surface: '#f1ebe6',
    text: '#241c19',
    mutedText: '#6b5d56',
  },
  // Indigo dye
  {
    primary: '#223a70',
    secondary: '#b3483b',
    background: '#fafaf8',
    surface: '#e6e9ef',
    text: '#141b2b',
    mutedText: '#575f70',
  },
  // Plum at night
  {
    primary: '#e3b7c8',
    secondary: '#8d5a6d',
    background: '#191015',
    surface: '#261a21',
    text: '#f6eef2',
    mutedText: '#bfa9b4',
  },
  // Signal yellow on graphite
  {
    primary: '#f2c230',
    secondary: '#5d6168',
    background: '#1b1d20',
    surface: '#26292d',
    text: '#f5f5f2',
    mutedText: '#aeb2b8',
  },
];
