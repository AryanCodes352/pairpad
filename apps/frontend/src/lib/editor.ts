import * as monaco from 'monaco-editor/esm/vs/editor/editor.api.js'
import 'monaco-editor/esm/vs/basic-languages/typescript/typescript.contribution.js'
import 'monaco-editor/esm/vs/basic-languages/javascript/javascript.contribution.js'
import 'monaco-editor/esm/vs/basic-languages/cpp/cpp.contribution.js'
import 'monaco-editor/esm/vs/basic-languages/java/java.contribution.js'
import 'monaco-editor/esm/vs/basic-languages/python/python.contribution.js'
import type { Source, Language } from '@pairpad/shared'
import { workspaceAccountProtocol } from '@pairpad/shared'
import 'monaco-editor/esm/vs/editor/contrib/find/browser/findController.js'
import 'monaco-editor/esm/vs/editor/contrib/bracketMatching/browser/bracketMatching.js'
import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker.js?worker'
import { MonacoBinding } from 'y-monaco'
import { WebsocketProvider } from 'y-websocket'
import * as Y from 'yjs'
import { roomDiagnostic } from './diagnostics'

self.MonacoEnvironment = { getWorker: () => new EditorWorker() }
monaco.editor.defineTheme('pairpad', {
  base: 'vs-dark',
  inherit: true,
  rules: [
    { token: 'keyword', foreground: 'ef92cf' },
    { token: 'string', foreground: 'a4dfac' },
    { token: 'number', foreground: 'ffbd84' },
  ],
  colors: {
    'editor.background': '#101017',
    'editor.foreground': '#edeaf7',
    'editorCursor.foreground': '#ff86a9',
    'editor.lineHighlightBackground': '#1a1924',
    'editorLineNumber.foreground': '#757287',
  },
})

export type Connection = 'Connecting' | 'Live' | 'Reconnecting' | 'Disconnected'

export function mountEditor(
  element: HTMLElement,
  id: string,
  file: Source,
  writable: boolean,
  setStatus: (s: Connection) => void,
  initialSessionVersion: number,
  userId: string,
) {
  const doc = new Y.Doc()
  const wsUrl = new URL('/sync/' + id, location.href)
  wsUrl.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  const provider = new WebsocketProvider(wsUrl.href, file.id, doc, {
    disableBc: true,
    connect: false,
    protocols: ['pairpad-editor', workspaceAccountProtocol + userId],
  })
  const model = monaco.editor.createModel('', file.language, monaco.Uri.parse('file:///' + file.id))
  model.setEOL(monaco.editor.EndOfLineSequence.LF)
  const editor = monaco.editor.create(element, {
    model,
    automaticLayout: true,
    readOnly: true,
    ariaLabel: 'Shared code editor',
    theme: document.documentElement.classList.contains('dark') ? 'pairpad' : 'vs',
    minimap: { enabled: false },
    fontSize: 15,
    lineHeight: 26,
    fontFamily: '"JetBrains Mono Variable", monospace',
    lineNumbersMinChars: 3,
    scrollBeyondLastLine: false,
    padding: { top: 22, bottom: 16 },
    wordWrap: 'on',
    tabSize: 2,
    insertSpaces: true,
    detectIndentation: false,
    contextmenu: false,
    stickyScroll: { enabled: false },
  })
  const binding = new MonacoBinding(
    doc.getText('code'),
    model,
    new Set([editor]),
    provider.awareness,
  )
  const undo = new Y.UndoManager(doc.getText('code'), { trackedOrigins: new Set([binding]) })
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyZ, () => undo.undo())
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyZ, () =>
    undo.redo(),
  )
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyY, () => undo.redo())
  const cursors = document.createElement('style')
  document.head.append(cursors)
  provider.awareness.on('change', () => {
    const ids = Array.from(provider.awareness.getStates().keys())
    // Only use numeric client IDs and local palette entries in generated styles.
    const colors = ['#76e1d1', '#ff96bc', '#bcabff', '#86c4ff', '#ffbd84']
    cursors.textContent = ids
      .filter((peer) => Number.isSafeInteger(peer) && peer !== doc.clientID)
      .map((peer) => {
        const color = colors[peer % colors.length]
        return `.yRemoteSelection-${peer}{background:${color}44}
   .yRemoteSelectionHead-${peer}{border-color:${color}}
   .yRemoteSelectionHead-${peer}::after{content:"Guest ${peer % 10000}";background:${color}}`
      })
      .join('\n')
  })
  provider.on('status', ({ status }: { status: string }) => {
    if (status === 'disconnected') setStatus('Reconnecting')
  })
  let sessionEnded = false
  let verifiedSession = initialSessionVersion
  let syncedSession = initialSessionVersion
  function resumeSession() {
    if (sessionEnded && verifiedSession > syncedSession) {
      sessionEnded = false
      provider.connect()
    }
  }
  provider.on('connection-close', (event: CloseEvent | null) => {
    if (event) roomDiagnostic('editor', 'socket-closed', { code: event.code })
  })
  provider.on('closed', (event: { code: number }) => {
    sessionEnded = event.code === 4401
    setStatus('Disconnected')
    editor.updateOptions({ readOnly: true })
    resumeSession()
  })
  let initialized = false
  provider.on('sync', (synced: boolean) => {
    if (!synced) return
    syncedSession = verifiedSession
    setStatus('Live')
    editor.updateOptions({ readOnly: !writable })
    if (!initialized) {
      initialized = true
      if (writable && window.innerWidth > 700) editor.focus()
    }
  })
  // React Strict Mode disposes its probe mount before opening a real socket.
  const start = window.setTimeout(() => provider.connect(), 0)
  return {
    read: () => model.getValue(),
    resumeSession: (version: number) => {
      verifiedSession = version
      resumeSession()
    },
    language: (language: Language) => monaco.editor.setModelLanguage(model, language),
    dispose: () => {
      clearTimeout(start)
      cursors.remove()
      provider.destroy()
      undo.destroy()
      binding.destroy()
      editor.dispose()
      model.dispose()
      doc.destroy()
    },
  }
}
