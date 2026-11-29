import { describe, expect, it, vi } from 'vitest'
import { externalLinkHandler } from './external-links'

describe('externalLinkHandler', () => {
  it('https URLs open in the default browser', () => {
    const open = vi.fn()
    externalLinkHandler(open)({ url: 'https://github.com/acme/api/pull/12' })
    expect(open).toHaveBeenCalledExactlyOnceWith('https://github.com/acme/api/pull/12')
  })

  it('other schemes are not opened', () => {
    const open = vi.fn()
    const handle = externalLinkHandler(open)
    for (const url of ['http://example.com', 'file:///etc/passwd', 'javascript:alert(1)']) {
      handle({ url })
    }
    expect(open).not.toHaveBeenCalled()
  })

  it('always denies a new window', () => {
    const handle = externalLinkHandler(() => {})
    expect(handle({ url: 'https://example.com' })).toEqual({ action: 'deny' })
    expect(handle({ url: 'file:///etc/passwd' })).toEqual({ action: 'deny' })
  })
})
