import type { ReactNode } from 'react';

/** [P39] A small pill: a status or a count. tone carries meaning. [P94] 'alert' is the one status colour, for an
 *  overdue item only; every other tone is ink or muted text on a neutral surface. */
export function Badge({ children, tone, ...rest }: { children: ReactNode; tone?: 'alert' | 'danger' | 'warning' | 'success' | 'accent' } & Record<string, unknown>): JSX.Element {
  return <span className={`ui-badge${tone ? ` ui-badge--${tone}` : ''}`} {...rest}>{children}</span>;
}
