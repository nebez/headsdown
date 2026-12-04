import assert from 'node:assert/strict';
import test from 'node:test';
import { decks } from '../src/decks.js';

test('every deck contains 80 distinct, nonempty prompts and has a unique ID', () => {
  assert.equal(decks.length, 15);
  assert.equal(new Set(decks.map(deck => deck.id)).size, 15);
  for (const deck of decks) {
    const words = deck.words.map(word => word.trim().toLocaleLowerCase());
    assert.equal(words.length, 80, deck.name);
    assert.equal(new Set(words).size, 80, deck.name);
    assert.ok(words.every(Boolean), deck.name);
  }
});
