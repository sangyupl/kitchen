import { SECTION_MIN } from '../shared/layout-limits'

// Prefer the low end if the range is impossible (window too small).
export const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(v, hi))

// Largest height a section may take: the column minus the footer and the other sections, leaving Agents SECTION_MIN.
export const maxSection = (room: number, others: number): number => Math.max(SECTION_MIN, room - others - SECTION_MIN)

// A saved section height, cut to what the column has room for now.
export const fitHeight = (h: number, room: number, others: number): number => clamp(h, SECTION_MIN, maxSection(room, others))
