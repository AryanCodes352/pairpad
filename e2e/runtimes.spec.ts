import { test, expect, type Page } from '@playwright/test'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const editor = (page: Page) => page.locator('.monaco-editor .view-lines').first()
const output = (page: Page) => page.getByLabel('Console output')
async function live(page: Page) {
  await expect(page.getByRole('status').filter({ hasText: 'Live' })).toBeVisible()
}
async function replace(page: Page, source: string) {
  await editor(page).click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.evaluate((text) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', text)
    document.activeElement?.dispatchEvent(
      new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }),
    )
  }, source)
}
const program = {
  javascript: [
    'index.js',
    'console.log("computed", Number(readline()) * 9)',
    'let value =',
    'SyntaxError',
  ],
  typescript: [
    'index.ts',
    'const value: number = Number(readline()); console.log("computed", value * 9)',
    'const value: number =',
    'Unexpected token',
  ],
  cpp: [
    'main.cpp',
    '#include <iostream>\nint main() { int n; std::cin >> n; std::cout << "computed " << n * 9 << std::endl; }',
    'int main() { return ; }',
    'compilation failed',
  ],
  java: [
    'Main.java',
    'import java.util.Scanner;\npublic class Main { public static void main(String[] args) { int n = new Scanner(System.in).nextInt(); System.out.println("computed " + n * 9); } }',
    'public class Main { public static void main(String[] args) { int broken = ; } }',
    'compilation failed',
  ],
  python: ['main.py', 'n = int(input())\nprint("computed", n * 9)', 'def missing(:', 'SyntaxError'],
} as const

for (const [language, [filename, typed, invalid, diagnostic]] of Object.entries(program)) {
  test(
    language + ' executes real source, reads stdin and reports diagnostics',
    async ({ page }) => {
      test.setTimeout(180000)
      await page.goto('/')
      await button(page, 'Create Room').click()
      await live(page)
      await page.getByLabel('Language', { exact: true }).selectOption(language)
      await expect(page).toHaveTitle(filename + ' · Pairpad')
      await live(page)
      await button(page, 'Run').click()
      await expect(output(page)).toContainText(
        language === 'typescript' ? 'Hello, Pairpad!' : 'Hello, World!',
        { timeout: 115000 },
      )
      await expect(button(page, 'Run')).toBeVisible()
      await replace(page, typed)
      await page.getByLabel('Standard input').fill('7\n')
      await button(page, 'Run').click()
      await expect(output(page)).toContainText('computed 63', { timeout: 115000 })
      await expect(button(page, 'Run')).toBeVisible()
      await replace(page, invalid)
      await button(page, 'Run').click()
      await expect(output(page)).toContainText(diagnostic, { timeout: 115000 })
    },
  )
}

test('language starters preserve previous edits across switching and reload', async ({ page }) => {
  await page.goto('/')
  await button(page, 'Create Room').click()
  await live(page)
  await replace(page, 'const preservedTypeScript = 51')
  const language = page.getByLabel('Language', { exact: true })
  await language.selectOption('python')
  await expect(page).toHaveTitle('main.py · Pairpad')
  await live(page)
  await expect(editor(page)).toContainText('Hello,')
  await replace(page, 'print("preserved Python")')
  await language.selectOption('typescript')
  await expect(page).toHaveTitle('index.ts · Pairpad')
  await expect(editor(page)).toContainText('preservedTypeScript')
  await live(page)
  await language.selectOption('python')
  await expect(editor(page)).toContainText('preserved')
  await live(page)
  await page.reload()
  await live(page)
  await expect(editor(page)).toContainText('preserved')
})

test('Stop and the timeout terminate an extended runtime worker', async ({ page }) => {
  await page.goto('/')
  await button(page, 'Create Room').click()
  await live(page)
  await page.getByLabel('Language', { exact: true }).selectOption('python')
  await expect(page).toHaveTitle('main.py · Pairpad')
  await live(page)
  await replace(page, 'while True:\n    pass')
  await button(page, 'Run').click()
  await expect(page.getByText('Running…', { exact: true })).toBeVisible({ timeout: 90000 })
  await button(page, 'Stop').click()
  await expect(output(page)).toContainText('Stopped.')
  await button(page, 'Run').click()
  await expect(output(page)).toContainText('Execution timed out.', { timeout: 110000 })
  await replace(page, 'print("Recovered")')
  await button(page, 'Run').click()
  await expect(output(page)).toContainText('Recovered', { timeout: 90000 })
})
