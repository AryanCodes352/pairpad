export function roomDiagnostic(area: 'call' | 'workspace' | 'editor', event: string, fields = {}) {
  try {
    if (localStorage.getItem('pairpad-diagnostics') === '1')
      console.info('[pairpad:' + area + ']', event, fields)
  } catch {
    // Browser privacy settings can disable storage.
  }
}
