export const languages = {
  typescript: 'TypeScript',
  javascript: 'JavaScript',
  cpp: 'C++',
  java: 'Java',
  python: 'Python',
}
export type Language = keyof typeof languages
export const extensions: Record<Language, string> = {
  typescript: 'ts',
  javascript: 'js',
  cpp: 'cpp',
  java: 'java',
  python: 'py',
}
export const starterNames: Record<Language, string> = {
  typescript: 'index.ts',
  javascript: 'index.js',
  cpp: 'main.cpp',
  java: 'Main.java',
  python: 'main.py',
}

export function starterCode(language: Language, name: string) {
  switch (language) {
    case 'cpp':
      return '#include <iostream>\n\nint main() {\n    std::cout << "Hello, World!\\n";\n}\n'
    case 'java':
      return (
        'public class ' +
        name.slice(0, -5) +
        ' {\n    public static void main(String[] args) {\n        System.out.println("Hello, World!");\n    }\n}\n'
      )
    case 'python':
      return 'print("Hello, World!")\n'
    case 'typescript':
      return 'const message: string = "Hello, World!"\nconsole.log(message)\n'
    case 'javascript':
      return 'console.log("Hello, World!")\n'
  }
}
export function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && Object.hasOwn(languages, value)
}
export function inferLanguage(name: string): Language | undefined {
  return (Object.keys(extensions) as Language[]).find((key) =>
    name.toLowerCase().endsWith('.' + extensions[key]),
  )
}
export function validFilename(name: unknown): name is string {
  return (
    typeof name === 'string' &&
    /^[a-z0-9_][a-z0-9_. -]{0,78}[a-z0-9_]$/i.test(name) &&
    !name.includes('..')
  )
}
export type Role = 'owner' | 'editor' | 'viewer'
export type Invite = {
  id: string
  role: 'viewer' | 'editor'
  recipient: string | null
  expiresAt: string
  createdAt: string
}
export type VersionInfo = { id: number; label: string; author: string | null; createdAt: string }
export type Version = VersionInfo & { files: { name: string; language: Language; code: string }[] }
export function inviteToken(input: string) {
  return input.trim().match(/#invite=([A-Za-z0-9_-]{43})$/)?.[1]
}
export interface Identity {
  id: string
  name: string
  guest: boolean
}
export interface Account extends Identity {
  rooms: { id: string; role: Role }[]
}
export interface Source {
  id: string
  name: string
  language: Language
}
export interface Member {
  id: string
  name: string
  role: Role
}
export interface ChatMessage {
  id: number
  name: string
  userId: string
  createdAt: string
  body: string
}
export interface WorkspaceState {
  id: string
  userId: string
  role: Role
  files: Source[]
  members: Member[]
  messages: ChatMessage[]
}
export function canEdit(role: Role) {
  return role === 'owner' || role === 'editor'
}
