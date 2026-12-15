import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { Avatar, ToolIcon } from './Icons';

afterEach(cleanup);

it('defaults to a full-size fox, supports compact portraits, and keeps decorative art out of the accessibility tree', () => {
  const view = render(<><Avatar /><Avatar animal="duck" small /><ToolIcon tool="hand" /></>);
  const [fox, duck] = view.container.querySelectorAll('.animal-avatar');
  expect(fox.classList.contains('small')).toBe(false);
  expect(duck.classList.contains('small')).toBe(true);
  expect(fox.querySelectorAll('svg path').length).toBeGreaterThan(duck.querySelectorAll('svg path').length);
  const icons = [...view.container.querySelectorAll('svg')];
  expect(icons.every((icon) => icon.getAttribute('aria-hidden') === 'true')).toBe(true);
  expect(icons.at(-1)?.getAttribute('width')).toBe('30');
  expect(icons.at(-1)?.getAttribute('height')).toBe('30');
});
