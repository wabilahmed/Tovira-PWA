import type { ReactNode } from 'react';

/**
 * [P93 · owner, Prompt 90] The Marker highlight (plan/brand.md): the only way the signed-in app shows the yellow, and
 * only on a detail Tovira caught. Never a button, a background, a badge, a progress bar or an icon. The styles are in
 * styles/marker.css; the guard fails if the yellow is used anywhere else.
 */
export function Marker({ children }: { children: ReactNode }): JSX.Element {
  return <span className="tov-marker">{children}</span>;
}

/**
 * The class for the CLIENT message a detail came from, in a chat: the whole bubble is marked and tilts by a degree.
 * The rep's own messages and notes are never marked: the marker is for what Tovira caught from the client.
 */
export const MARKED_MESSAGE = 'tov-marker--message';
