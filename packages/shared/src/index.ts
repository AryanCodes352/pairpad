export * from './workspace.ts'
export * from './call.ts'
export interface RoomInfo {
  id: string
}
export const roomPattern = /^[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/
export function parseRoom(input: string): string | null {
  let code = input.trim()
  if (/^https?:\/\//i.test(code)) {
    try {
      const path = new URL(code).pathname
      if (!path.startsWith('/room/')) return null
      code = path.slice(6).replace(/\/$/, '')
    } catch {
      return null
    }
  }
  code = code.toLowerCase()
  return roomPattern.test(code) ? code : null
}
export const initialCode = `function greet(name: string) {
  return \`Hello, \${name}!\`
}

console.log(greet("Pairpad"))
`
