import { expect, test } from '@playwright/test'
import {
  cliTokensFromArgv,
  formatCliHelp,
  formatCliText,
  parseCliRequest
} from '../src/shared/cliProtocol'

test.describe('CLI protocol @smoke', () => {
  test('finds tokens after --cli and ignores electron noise', () => {
    expect(
      cliTokensFromArgv([
        'C:\\plexo.exe',
        '.',
        '--inspect=0',
        '--cli',
        'pause',
        '--all',
        '--json'
      ])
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
})
