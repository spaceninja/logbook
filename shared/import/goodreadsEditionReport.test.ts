import { describe, expect, it } from 'vitest';
import type { Item } from '../types/item';
import { reportEditionChanges } from './goodreadsEditionReport';
import { newBookSkeleton, type SyncShelf } from './goodreadsSync';
import { parseWidget, WIDGET_LIMIT } from './goodreadsWidget';

const first = {
	id: '910001',
	title: 'Clockwork Orchard',
	author: 'Casey Lantern',
};
const second = { ...first, id: '910002' };
const ownerNote = 'Private fixture note';
const oldId = 'book-goodreads-910001';
const nextId = 'book-goodreads-910002';
const candidateLine =
	'Possible edition match: book-goodreads-910001 (not observed) → book-goodreads-910002 (observed)';

function book(entry: typeof first): Item {
	return newBookSkeleton({
		bookId: entry.id,
		title: entry.title,
		author: entry.author,
		shelf: 'to-read',
	});
}

function widget(entries: (typeof first & { noCover?: boolean })[]): string {
	const html = entries
		.map(({ id, title, author, noCover }) => {
			const cover = noCover ? 'nophoto.jpg' : `books/1111l/${id}._SY75_.jpg`;
			return (
				'<div class="gr_custom_each_container_7">' +
				'<div class="gr_custom_book_container_7">' +
				`<a title="${title}"><img src="https://covers.example.invalid/${cover}">` +
				'</a></div><div class="gr_custom_author_7">' +
				`<a>${author}</a></div></div>`
			);
		})
		.join('');
	return `var widget_code = '${html}';`;
}

const reader =
	(windows: Partial<Record<SyncShelf, string>>) => async (shelf: SyncShelf) =>
		parseWidget(windows[shelf] ?? widget([]), shelf);

describe('Goodreads edition report', () => {
	it('reports an unobserved plausible match and leaves both records and owner fields intact', async () => {
		const old = {
			...book(first),
			notes: ownerNote,
			is_purchased: true,
			is_prioritized: true,
			my_rating: 6,
		};
		const replacement = book(second);
		const fetchShelf = reader({ 'currently-reading': widget([second]) });
		const stored = [old, replacement];
		const saved = structuredClone(stored);

		const initial = await reportEditionChanges(fetchShelf, async () => [old]);
		const repeat = await reportEditionChanges(fetchShelf, async () => stored);

		expect(initial).toContain(candidateLine);
		expect(repeat).toBe(initial);
		expect(stored).toEqual(saved);
		expect(initial).not.toContain(ownerNote);
		expect(initial).not.toContain(first.title);
		expect(initial).not.toContain(first.author);
		expect(initial).not.toContain('my_rating');
	});

	it('keeps observed editions separate and ignores non-Goodreads or unrelated records', async () => {
		const stored = [
			book(first),
			book(second),
			book({ ...first, id: '910003', author: 'Another Author' }),
			book({ ...first, id: '910004', title: 'Clockwork Orchard Part Two' }),
			{ ...book(first), id: 'book-goodreads-malformed' },
			{ ...book(first), id: 'book-google-books-abc' },
		];
		const fetchShelf = reader({
			'to-read': widget([first]),
			'currently-reading': widget([second]),
		});

		const output = await reportEditionChanges(fetchShelf, async () => stored);

		expect(output).toContain(
			'No possible edition matches in these widget windows.',
		);
		expect(output).not.toContain(oldId);
		expect(output).not.toContain(nextId);
	});

	it('lists ambiguity in a stable order and only once per ID pair', async () => {
		const other = { ...first, id: '910000' };
		const fetchShelf = reader({
			'to-read': widget([second]),
			'currently-reading': widget([second]),
		});

		const output = await reportEditionChanges(fetchShelf, async () => [
			book(first),
			book(other),
		]);

		expect(
			output
				.split('\n')
				.filter((line) => line.startsWith('Possible edition match:')),
		).toEqual([
			'Possible edition match: book-goodreads-910000 (not observed) → book-goodreads-910002 (observed)',
			candidateLine,
		]);
	});

	it('describes capped and unreadable windows without treating either as an absence guarantee', async () => {
		const cappedEntries = Array.from({ length: WIDGET_LIMIT }, (_, i) => ({
			id: String(920000 + i),
			title: `Control ${i}`,
			author: 'Nobody Matched',
		}));
		const fetchShelf = reader({
			'to-read': widget([...cappedEntries, first].slice(0, WIDGET_LIMIT)),
			'currently-reading': widget([second, { ...first, noCover: true }]),
		});

		const output = await reportEditionChanges(fetchShelf, async () => [
			book(first),
		]);

		expect(output).toContain(candidateLine);
		expect(output).toContain(
			'to-read: 100 readable, 0 without an ID (window limit reached)',
		);
		expect(output).toContain('currently-reading: 1 readable, 1 without an ID');
		expect(output).toContain('Widget windows can hide editions');
	});

	it('does not query stored books after a shelf fails', async () => {
		let reads = 0;
		const fetchShelf = reader({
			'currently-reading': widget([second]),
			read: 'invalid widget',
		});

		await expect(
			reportEditionChanges(fetchShelf, async () => {
				reads++;
				return [book(first)];
			}),
		).rejects.toThrow('read widget: response has no widget_code');
		expect(reads).toBe(0);
	});

	it('reports no matches for valid empty windows without querying stored books', async () => {
		let reads = 0;
		const output = await reportEditionChanges(reader({}), async () => {
			reads++;
			return [book(first)];
		});

		expect(output).toContain(
			'No possible edition matches in these widget windows.',
		);
		expect(reads).toBe(0);
	});
});
