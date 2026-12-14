import type { Item } from '../types/item';
import { makeBookId } from '../utils/itemId';
import { bookTitleKey, findBookTwin } from './bookTwin';
import { newBookSkeleton, SYNC_SHELVES, type SyncShelf } from './goodreadsSync';
import { WIDGET_LIMIT, type WidgetShelf } from './goodreadsWidget';

/**
 * Compare Goodreads-keyed books against the editions readable in the current
 * widget windows. A hint means the IDs plausibly name editions of the same work.
 * The windows can omit real shelf entries, so hints are only for review.
 */
export async function reportEditionChanges(
	readShelf: (shelf: SyncShelf) => Promise<WidgetShelf>,
	readBooks: () => Promise<readonly Item[]>,
): Promise<string> {
	const windows = await Promise.all(
		SYNC_SHELVES.map(async (shelf) => ({ shelf, ...(await readShelf(shelf)) })),
	);
	const observed = new Map(
		windows.flatMap(({ books }) =>
			books.map(
				(book) => [makeBookId('goodreads', book.bookId), book] as const,
			),
		),
	);
	const stored = observed.size > 0 ? await readBooks() : [];
	const candidates = stored.filter(
		({ type, id }) =>
			type === 'book' && /^book-goodreads-\d+$/.test(id) && !observed.has(id),
	);

	const hints = new Set<string>();
	for (const [id, book] of observed) {
		if (!bookTitleKey(book.title)) continue;
		const match = findBookTwin(candidates, newBookSkeleton(book));
		if (match.kind === 'none') continue;
		const plausible =
			match.kind === 'ambiguous' ? match.candidates : [match.twin];
		for (const candidate of plausible) {
			hints.add(
				`Possible edition match: ${candidate.id} (not observed) → ${id} (observed)`,
			);
		}
	}

	const coverage = windows.map(({ shelf, books, skipped }) => {
		const limit =
			books.length + skipped.length >= WIDGET_LIMIT
				? ' (window limit reached)'
				: '';
		return `${shelf}: ${books.length} readable, ${skipped.length} without an ID${limit}`;
	});
	return [
		'Goodreads edition report. Widget windows can hide editions beyond the limit or without a usable ID.',
		...coverage,
		...(hints.size > 0
			? [...hints].sort()
			: ['No possible edition matches in these widget windows.']),
	].join('\n');
}
