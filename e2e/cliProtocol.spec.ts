import { expect, test } from '@playwright/test'
import {
  cliTokensFromArgv,
  formatCliHelp,
  formatCliText,
  parseCliList,
  parseCliRequest
} from '../src/shared/cliProtocol'

test.describe('CLI protocol @smoke', () => {
  test('finds tokens after --cli and ignores electron noise', () => {
    expect(
      cliTokensFromArgv(['C:\\plexo.exe', '.', '--inspect=0', '--cli', 'pause', '--all', '--json'])
    ).toEqual(['pause', '--all', '--json'])
    expect(cliTokensFromArgv(['plexo', 'magnet:?xt=urn:btih:abc'])).toBeNull()
  })

  test('parses pause/start/stop aliases and requires targets', () => {
    expect(parseCliRequest(['pause', '--all'])).toEqual({
      action: 'pause',
      ids: [],
      all: true,
      json: false
    })
    expect(parseCliRequest(['resume', 'id-1'])).toEqual({
      action: 'start',
      ids: ['id-1'],
      all: false,
      json: false
    })
    expect(parseCliRequest(['cancel', 'a', 'b', '--json'])).toEqual({
      action: 'stop',
      ids: ['a', 'b'],
      all: false,
      json: true
    })
    expect(parseCliRequest(['pause'])).toHaveProperty('error')
    expect(parseCliRequest(['nope'])).toHaveProperty('error')
  })

  test('help text lists the verbs', () => {
    expect(formatCliHelp()).toMatch(/--cli pause/)
    expect(formatCliHelp()).toMatch(/--cli add/)
    expect(formatCliHelp()).toMatch(/--cli remove/)
    expect(
      formatCliText({
        ok: true,
        action: 'pause',
        message: 'Paused 1 download(s): abc',
        ids: ['abc'],
        errors: []
      })
    ).toBe('Paused 1 download(s): abc')
  })

  test('parses add with its folder and name', () => {
    expect(
      parseCliRequest(['add', '--dir', 'E:\\models', '--name', 'a.bin', 'https://x.test/y'])
    ).toEqual({
      action: 'add',
      ids: [],
      all: false,
      json: false,
      url: 'https://x.test/y',
      dir: 'E:\\models',
      name: 'a.bin'
    })
    expect(parseCliRequest(['add', '--from', 'list.tsv', '--json'])).toEqual({
      action: 'add',
      ids: [],
      all: false,
      json: true,
      from: 'list.tsv'
    })
  })

  test('refuses an add it could only half follow', () => {
    for (const tokens of [
      ['add'],
      ['add', 'https://x.test/a', 'https://x.test/b'],
      ['add', '--from', 'list.tsv', 'https://x.test/a'],
      ['add', '--from', 'list.tsv', '--name', 'a.bin'],
      ['add', 'https://x.test/a', '--dir'],
      ['pause', '--all', '--delete-file']
    ]) {
      expect(parseCliRequest(tokens), tokens.join(' ')).toHaveProperty('error')
    }
  })

  test('parses remove, its aliases, and history', () => {
    expect(parseCliRequest(['delete', 'id-1', '--delete-file'])).toEqual({
      action: 'remove',
      ids: ['id-1'],
      all: false,
      json: false,
      deleteFile: true
    })
    expect(parseCliRequest(['rm', '--all'])).toMatchObject({ action: 'remove', all: true })
    expect(parseCliRequest(['remove'])).toHaveProperty('error')
    expect(parseCliRequest(['history'])).toMatchObject({ action: 'history' })
  })

  test('reads a list file of links, folders and names', () => {
    expect(
      parseCliList(
        '\ufeff# models\r\nhttps://x.test/a\tE:\\one\ta.bin\r\n\r\nhttps://x.test/b\tE:\\two\r\nhttps://x.test/c\r\n'
      )
    ).toEqual([
      { url: 'https://x.test/a', dir: 'E:\\one', name: 'a.bin' },
      { url: 'https://x.test/b', dir: 'E:\\two' },
      { url: 'https://x.test/c' }
    ])
  })
})
