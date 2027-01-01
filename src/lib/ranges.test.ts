import { describe, expect, it } from 'vitest'
import { expandRange } from './ranges'

describe('expandRange', () => {
  it('expands numeric ranges and lists', () => {
    expect(expandRange('101-104, 201')).toEqual(['101', '102', '103', '104', '201'])
  })
  it('keeps prefixes and zero padding', () => {
    expect(expandRange('FE-01 - 03')).toEqual(['FE-01', 'FE-02', 'FE-03'])
  })
  it('accepts one per line and removes duplicates', () => {
    expect(expandRange('Lobby\nGym\nLobby')).toEqual(['Lobby', 'Gym'])
  })
})
