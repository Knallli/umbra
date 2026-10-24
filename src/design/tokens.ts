export const color = {
  bg: '#0A0A0B', surface: '#141416', surfaceRaised: '#1C1C1F', border: '#2A2A2E',
  text: '#F5F5F7', textSecondary: '#A1A1A6', textTertiary: '#6E6E73',
  accent: '#FFB547', accentPressed: '#E89F35', onAccent: '#1A1206',
  danger: '#FF5A52', success: '#4CD07D', overlay: 'rgba(0,0,0,0.6)',
} as const;
export const space = { xxs: 4, xs: 8, sm: 12, md: 16, lg: 24, xl: 32, xxl: 48 } as const;
export const radius = { sm: 8, md: 12, lg: 20, pill: 999 } as const;
export const type = {
  largeTitle: { fontSize: 34, fontWeight: '700', letterSpacing: 0.4 },
  title: { fontSize: 22, fontWeight: '600' },
  body: { fontSize: 17, fontWeight: '400' },
  callout: { fontSize: 15, fontWeight: '500' },
  caption: { fontSize: 13, fontWeight: '400' },
  micro: { fontSize: 11, fontWeight: '600', letterSpacing: 0.6, textTransform: 'uppercase' },
  value: { fontSize: 13, fontWeight: '500', fontVariant: ['tabular-nums'] },
} as const;
export const motion = { fast: 120, base: 200, slow: 320 } as const; // ms, ease-out; sheets use springs
/** Muted category tints for settings icon tiles and setup cards. Never amber; the accent stays reserved for action and active state. */
export const tile = {
  camera: '#5E7CE2', library: '#3FA796', export: '#8E6FD6', immich: '#D9695F', about: '#7C8089',
} as const;
