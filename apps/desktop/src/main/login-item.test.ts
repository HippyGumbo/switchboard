import { describe, expect, it } from 'vitest'
import { effectiveStartAtLogin, launchedAtLogin } from './login-item'

describe('effectiveStartAtLogin', () => {
  it('first packaged run defaults to start at login', () => {
    expect(effectiveStartAtLogin({}, true)).toBe(true)
  })

  it('dev never starts at login', () => {
    expect(effectiveStartAtLogin({}, false)).toBe(false)
    expect(effectiveStartAtLogin({ startAtLogin: true }, false)).toBe(false)
  })

  it('stored false stays false', () => {
    expect(effectiveStartAtLogin({ startAtLogin: false }, true)).toBe(false)
  })
})

describe('launchedAtLogin', () => {
  it('--hidden or wasOpenedAtLogin means launched at login', () => {
    expect(launchedAtLogin(['app.exe', '--hidden'], false)).toBe(true)
    expect(launchedAtLogin(['app.exe'], true)).toBe(true)
    expect(launchedAtLogin(['app.exe'], false)).toBe(false)
  })
})
