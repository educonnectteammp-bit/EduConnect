import { expect, it } from 'vitest';
import { openItem } from './navMatch';

const items = [
  { to: '/', label: 'Dashboard', end: true },
  { to: '/fees', label: 'Fees' },
  { to: '/fees/structures', label: 'Fee structures' },
];
const name = (path: string) => openItem(items, path)?.label;

it('finds the menu item closest to an address', () => {
  expect(name('/')).toBe('Dashboard');
  expect(name('/fees')).toBe('Fees');
  expect(name('/fees/42')).toBe('Fees');
  expect(name('/fees/structures/7')).toBe('Fee structures');
  expect(name('/feesolution')).toBeUndefined();
  expect(name('/elsewhere')).toBeUndefined();
});
