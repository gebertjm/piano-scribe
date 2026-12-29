import type { ComponentChildren } from 'preact';
import { signal } from '@preact/signals';

export const route = signal(location.hash.slice(1) || '/');
addEventListener('hashchange', () => { route.value = location.hash.slice(1) || '/'; });
export const go = (to: string, replace = false) => { if (replace) location.replace('#' + to); else location.hash = to; };

export const clock = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
export const when = (t: number): string => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

const PATHS = {
  back: 'M15 5l-7 7 7 7', play: 'M8 5l11 7-11 7z', pause: 'M8 5v14M16 5v14', more: 'M5 12h.01M12 12h.01M19 12h.01', bin: 'M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12',
};
export const Icon = ({ name }: { name: keyof typeof PATHS }) => (
  <svg viewBox="0 0 24 24" fill={name === 'play' ? 'currentColor' : 'none'} stroke="currentColor" stroke-width={name === 'more' ? 3 : 2} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg>
);

export const Bar = ({ title, back = '/', children }: { title: ComponentChildren; back?: string; children?: ComponentChildren }) => (
  <header class="bar"><button class="icon" aria-label="Back" onClick={() => go(back)}><Icon name="back" /></button><h1>{title}</h1>{children}</header>
);

export function save(blob: Blob, name: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
