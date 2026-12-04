import assert from 'node:assert/strict';
import test from 'node:test';
import { decks } from '../src/decks.js';

test('decks have difficulty ratings and distinct prompts within the supported size range', () => {
  const largest = new Set(['movies', 'animals', 'food', 'actions', 'objects']);
  const expanded = new Set(['music', 'tv', 'sports', 'places', 'cartoons', 'jobs']);
  const ids = new Set(decks.map(deck => deck.id));
  assert.equal(decks.length % 2, 0, 'the two-column phone grid ends with a full row');
  assert.equal(ids.size, decks.length);
  for (const id of ['harry-potter', 'star-wars', 'places', 'songs']) assert.ok(ids.has(id), id);
  for (const deck of decks) {
    const words = deck.words.map(word => word.trim().toLocaleLowerCase());
    const minimum = largest.has(deck.id) ? 200 : expanded.has(deck.id) ? 150 : 80;
    assert.ok(words.length >= minimum && words.length <= 200, deck.name);
    assert.ok(['Easy', 'Medium', 'Hard'].includes(deck.difficulty), deck.name);
    assert.equal(new Set(words).size, words.length, deck.name);
    assert.ok(words.every(Boolean), deck.name);
  }
});
