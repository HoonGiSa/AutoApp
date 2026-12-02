import test from 'node:test';
import assert from 'node:assert/strict';
import {lineColor, shortLine} from '../../public/transit/line-colors.js';

test('subway lines use official colors, named lines before numbers', () => {
  assert.equal(lineColor(1, '수도권 7호선'), '#747F00');
  assert.equal(lineColor(1, '수도권 1호선'), '#0052A4');
  assert.equal(lineColor(1, '인천 1호선'), '#7CA8D5');
  assert.equal(lineColor(1, '신분당선'), '#D4003B');
  assert.equal(lineColor(1, '알 수 없는 선'), '#5A6B7C');
});

test('bus colors are guessed from the route number', () => {
  assert.equal(lineColor(2, '9401'), '#E60012');
  assert.equal(lineColor(2, 'M7106'), '#E60012');
  assert.equal(lineColor(2, '5626'), '#5BB025');
  assert.equal(lineColor(2, '종로11'), '#5BB025');
  assert.equal(lineColor(2, '160'), '#3D5BAB');
  assert.equal(lineColor(3, ''), null);
});

test('short line names drop the region prefix', () => {
  assert.equal(shortLine('수도권 7호선'), '7호선');
  assert.equal(shortLine('종로11'), '종로11');
  assert.equal(shortLine(''), '노선');
});
