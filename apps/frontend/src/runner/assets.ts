export function runtimeAsset(path: string) {
  return new URL('/runtimes/' + path, self.location.origin).href
}

export async function runtimeBytes(path: string) {
  const response = await fetch(runtimeAsset(path), { credentials: 'omit' })
  if (!response.ok) throw new Error('A browser runtime asset could not be loaded.')
  return new Uint8Array(await response.arrayBuffer())
}
