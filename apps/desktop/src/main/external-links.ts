/** Opens https URLs in the default browser and never opens an Electron window. */
export function externalLinkHandler(
  open: (url: string) => unknown
): (d: { url: string }) => { action: 'deny' } {
  return ({ url }) => {
    if (url.startsWith('https://')) open(url)
    return { action: 'deny' }
  }
}
