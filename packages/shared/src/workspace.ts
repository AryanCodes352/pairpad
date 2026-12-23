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
