import { expect, test } from 'bun:test';
import { deletionMarkerTimestamps } from './activityDeletion';

const event = (id: string, timestamp: number) => ({ id, timestamp });

test('a deleted stretch after real activity starts with a marker, so its time is not handed back', () => {
  const stream = [event('a', 0), event('b', 10), event('c', 20), event('d', 30)];
  expect(deletionMarkerTimestamps(stream, new Set(['b', 'c']))).toEqual([10]);
});

test('separate deleted stretches each get a marker', () => {
  const stream = [event('a', 0), event('b', 10), event('c', 20), event('d', 30), event('e', 40)];
  expect(deletionMarkerTimestamps(stream, new Set(['b', 'd']))).toEqual([10, 30]);
});

test('no marker is needed at the start of history', () => {
  const stream = [event('a', 0), event('b', 10), event('c', 20)];
  expect(deletionMarkerTimestamps(stream, new Set(['a', 'b']))).toEqual([]);
});

test('an unlock with the same timestamp as the app before never swallows the marker', () => {
  const stream = [event('pdf', 0), event('unlock', 10), event('pdf-again', 10), event('film', 20)];
  expect(deletionMarkerTimestamps(stream, new Set(['film']))).toEqual([20]);
  expect(deletionMarkerTimestamps([event('unlock', 10), event('film', 20)], new Set(['film']))).toEqual([20]);
});

test('order of the stream does not matter', () => {
  const stream = [event('c', 20), event('a', 0), event('b', 10)];
  expect(deletionMarkerTimestamps(stream, new Set(['c']))).toEqual([20]);
});
