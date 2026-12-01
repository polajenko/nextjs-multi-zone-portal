import { expect, test } from 'vitest';
import RootLayout, { metadata } from './layout.jsx';

test('the layout renders only this app\'s page, with no host navigation', () => {
  const html = RootLayout({ children: 'page body' });
  expect(html.type).toBe('html');
  expect(html.props.lang).toBe('en');
  const main = html.props.children.props.children;
  expect(main.type).toBe('main');
  expect(main.props.children).toBe('page body');
  expect(metadata.title).toBe('Billing');
});
