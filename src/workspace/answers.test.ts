import { describe, expect, it } from 'vitest'
import { readBridgePath, readChanged, readClaimed, readFailure, readListedCopy, readOpened, readStamp, readVersion } from './answers'

const V64 = 'a'.repeat(64)
const V32 = '0123456789abcdef'.repeat(2)
const copy = { id: V32, folder: 'shop', here: true, savedAt: '2026-01-02T03:04:05Z', items: 3 }
const at = (text: string) => ({ ...copy, savedAt: new Date(text) })

/** Each row is an input and what the reader makes of it. A refused input gives `undefined`. */
function table(read: (v: unknown) => unknown, rows: [string, unknown, unknown][]) {
  it.each(rows)('%s', (_name, input, expected) => expect(read(input)).toEqual(expected))
}

describe('readOpened', () => {
  table(readOpened, [
    ['root and name', { root: 'r', name: 'n' }, { root: 'r', name: 'n' }],
    ['all four', { root: 'r', name: 'n', folder: 'f', path: '/p' }, { root: 'r', name: 'n', folder: 'f', path: '/p' }],
    ['extra keys are left out', { root: 'r', name: 'n', more: 1 }, { root: 'r', name: 'n' }],
    ['optional keys that are undefined', { root: 'r', name: 'n', folder: undefined }, { root: 'r', name: 'n' }],
    ['empty strings', { root: '', name: '' }, { root: '', name: '' }],
    ['no name', { root: 'r' }, undefined],
    ['root a number', { root: 1, name: 'n' }, undefined],
    ['folder null', { root: 'r', name: 'n', folder: null }, undefined],
    ['path a number', { root: 'r', name: 'n', path: 3 }, undefined],
    ['null', null, undefined],
    ['undefined', undefined, undefined],
    ['array', [], undefined],
    ['text', 'root', undefined],
  ])
})

describe('readStamp', () => {
  table(readStamp, [
    ['two numbers', { lastModified: 1, size: 2 }, { lastModified: 1, size: 2 }],
    ['negative and fractions', { lastModified: -1.5, size: 0.5 }, { lastModified: -1.5, size: 0.5 }],
    ['extra keys are left out', { lastModified: 1, size: 2, x: 1 }, { lastModified: 1, size: 2 }],
    ['NaN', { lastModified: NaN, size: 2 }, undefined],
    ['Infinity', { lastModified: 1, size: Infinity }, undefined],
    ['text number', { lastModified: '1', size: 2 }, undefined],
    ['missing size', { lastModified: 1 }, undefined],
    ['null', null, undefined],
    ['array', [1, 2], undefined],
  ])
})

describe('readFailure', () => {
  table(readFailure, [
    ['a code', { error: 'missing' }, 'missing'],
    ['a code with more', { error: 'changed', version: V64 }, 'changed'],
    ['empty code', { error: '' }, ''],
    ['code a number', { error: 4 }, undefined],
    ['no code', {}, undefined],
    ['null', null, undefined],
    ['text', 'missing', undefined],
    ['array', ['missing'], undefined],
  ])
})

describe('readVersion', () => {
  table(readVersion, [
    ['64 hex', V64, V64],
    ['digits and letters', '0123456789abcdef'.repeat(4), '0123456789abcdef'.repeat(4)],
    ['63 hex', 'a'.repeat(63), undefined],
    ['65 hex', 'a'.repeat(65), undefined],
    ['capital letters', 'A'.repeat(64), undefined],
    ['non hex', 'g'.repeat(64), undefined],
    ['a newline at the end', `${V64}\n`, undefined],
    ['null (no header)', null, undefined],
    ['a number', 1, undefined],
  ])
})

describe('readListedCopy', () => {
  const saved = (text: string) => ({ ...copy, savedAt: text })
  table(readListedCopy, [
    ['a copy', copy, at('2026-01-02T03:04:05Z')],
    ['extra keys are left out', { ...copy, x: 1 }, at('2026-01-02T03:04:05Z')],
    ['an offset', saved('2026-01-02T03:04:05+02:00'), at('2026-01-02T03:04:05+02:00')],
    ['an offset at the edge', saved('2026-01-02T03:04:05-23:59'), at('2026-01-02T03:04:05-23:59')],
    ['milliseconds', saved('2026-01-02T03:04:05.123Z'), at('2026-01-02T03:04:05.123Z')],
    ['many fraction digits', saved('2026-01-02T03:04:05.123456789Z'), at('2026-01-02T03:04:05.123Z')],
    ['a leap day', saved('2024-02-29T00:00:00Z'), at('2024-02-29T00:00:00Z')],
    ['the leap day of 2000', saved('2000-02-29T00:00:00Z'), at('2000-02-29T00:00:00Z')],
    ['a leap day that is none', saved('2026-02-29T00:00:00Z'), undefined],
    ['1900 is no leap year', saved('1900-02-29T00:00:00Z'), undefined],
    ['month 13', saved('2026-13-01T00:00:00Z'), undefined],
    ['day 31 of April', saved('2026-04-31T00:00:00Z'), undefined],
    ['hour 24', saved('2026-01-02T24:00:00Z'), undefined],
    ['minute 60', saved('2026-01-02T03:60:00Z'), undefined],
    ['second 60', saved('2026-01-02T03:04:60Z'), undefined],
    ['no seconds', saved('2026-01-02T03:04Z'), undefined],
    ['no zone', saved('2026-01-02T03:04:05'), undefined],
    ['a lowercase t', saved('2026-01-02t03:04:05Z'), undefined],
    ['a lowercase z', saved('2026-01-02T03:04:05z'), undefined],
    ['an offset without a colon', saved('2026-01-02T03:04:05+0200'), undefined],
    ['an offset of 24 hours', saved('2026-01-02T03:04:05+24:00'), undefined],
    ['a space', saved('2026-01-02 03:04:05Z'), undefined],
    ['a date only', saved('2026-01-02'), undefined],
    ['a trailing dot', saved('2026-01-02T03:04:05.Z'), undefined],
    ['a date object', { ...copy, savedAt: new Date() }, undefined],
    ['id of 31', { ...copy, id: V32.slice(1) }, undefined],
    ['id of 33', { ...copy, id: `${V32}0` }, undefined],
    ['id with capitals', { ...copy, id: V32.toUpperCase() }, undefined],
    ['here as text', { ...copy, here: 'true' }, undefined],
    ['no folder', { ...copy, folder: undefined }, undefined],
    ['items zero', { ...copy, items: 0 }, { ...at('2026-01-02T03:04:05Z'), items: 0 }],
    ['items negative', { ...copy, items: -1 }, undefined],
    ['items a fraction', { ...copy, items: 1.5 }, undefined],
    ['items past the safe integers', { ...copy, items: 2 ** 53 }, undefined],
    ['items the largest safe integer', { ...copy, items: 2 ** 53 - 1 }, { ...at('2026-01-02T03:04:05Z'), items: 2 ** 53 - 1 }],
    ['items NaN', { ...copy, items: NaN }, undefined],
    ['items text', { ...copy, items: '3' }, undefined],
    ['null', null, undefined],
    ['array', [copy], undefined],
  ])
})

describe('readChanged', () => {
  table(readChanged, [
    ['a version', { error: 'changed', version: V64 }, { error: 'changed', version: V64 }],
    ['none', { error: 'changed', version: 'none' }, { error: 'changed', version: null }],
    ['extra keys are left out', { error: 'changed', version: V64, x: 1 }, { error: 'changed', version: V64 }],
    ['another code', { error: 'missing', version: V64 }, undefined],
    ['no version', { error: 'changed' }, undefined],
    ['a null version', { error: 'changed', version: null }, undefined],
    ['a short version', { error: 'changed', version: 'abc' }, undefined],
    ['None in capitals', { error: 'changed', version: 'None' }, undefined],
    ['null', null, undefined],
    ['array', [], undefined],
  ])
})

describe('readBridgePath and readClaimed', () => {
  table(readBridgePath, [
    ['a path', { bridgePath: '/code/shop' }, '/code/shop'],
    ['an empty path', { bridgePath: '' }, ''],
    ['extra keys', { bridgePath: '/a', handle: {} }, '/a'],
    ['a number', { bridgePath: 4 }, undefined],
    ['nothing', {}, undefined],
    ['a text', 'text', undefined],
    ['null', null, undefined],
    ['array', ['/a'], undefined],
  ])
  table(readClaimed, [
    ['a path', { path: '/code/shop' }, '/code/shop'],
    ['extra keys', { path: '/a', x: 1 }, '/a'],
    ['a number', { path: 4 }, undefined],
    ['nothing', {}, undefined],
    ['null', null, undefined],
  ])
})
