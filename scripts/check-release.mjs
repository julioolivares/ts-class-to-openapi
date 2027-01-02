/**
 * Checks that everything is ready for a release, and says which command creates
 * the version. It stops at the first problem. It does not change the version,
 * and it does not publish or push anything. RELEASING.md explains the rest.
 *
 *     pnpm release:check
 */
import { execSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'

const BRANCH = 'main'

/** The files of the package that are not in `dist`. */
const ROOT_FILES = ['LICENSE', 'README.md', 'package.json']

/** The CommonJS build includes the client of TypeScript, so these have to go. */
const LICENSES = [
  'dist/licenses/typescript/LICENSE',
  'dist/licenses/typescript/NOTICE.txt',
]

/** Runs a command and shows its output. */
const run = command => execSync(command, { stdio: 'inherit' })

/** Runs a command and returns its output. */
const read = command =>
  execSync(command, { encoding: 'utf8', stdio: 'pipe' }).trim()

function checkGit() {
  const branch = read('git branch --show-current')
  if (branch !== BRANCH) {
    throw new Error(`The branch is "${branch}". Use: git switch ${BRANCH}`)
  }

  const changes = read('git status --short')
  if (changes) {
    throw new Error(
      `There are changes without a commit, or new files:\n${changes}`
    )
  }

  read(`git fetch --tags origin ${BRANCH}`)
  if (read('git rev-parse HEAD') !== read(`git rev-parse origin/${BRANCH}`)) {
    throw new Error(
      `${BRANCH} is not equal to the one in GitHub. Use: git pull, or git push`
    )
  }
}

function checkNpmAccount() {
  try {
    console.log(`You are ${read('npm whoami')}`)
  } catch {
    throw new Error('npm does not know who you are. Use: npm login')
  }
}

/** Every path in a field of package.json, like `exports`, without the `./`. */
const getPaths = field =>
  typeof field === 'string'
    ? [field.replace(/^\.\//, '')]
    : Object.values(field).flatMap(getPaths)

function checkPackageFiles({ main, module, types, bin, exports }) {
  const [{ files, unpackedSize }] = JSON.parse(
    read('npm pack --dry-run --json --ignore-scripts')
  )
  const paths = files.map(({ path }) => path)

  const expected = new Set([
    ...ROOT_FILES,
    ...LICENSES,
    ...getPaths([main, module, types, bin, exports]),
  ])
  const missing = [...expected].filter(path => !paths.includes(path))
  if (missing.length > 0) {
    throw new Error(`The package does not have: ${missing.join(', ')}`)
  }

  const unexpected = paths.filter(
    path =>
      path.endsWith('.map') ||
      !(path.startsWith('dist/') || ROOT_FILES.includes(path))
  )
  if (unexpected.length > 0) {
    throw new Error(`The package has: ${unexpected.join(', ')}`)
  }

  console.log(`${paths.length} files, ${Math.round(unpackedSize / 1000)} kB`)
}

/** The first section of a changelog, which is the one of the newest version. */
function firstSection(changelog) {
  const sections = changelog.split(/^(?=## )/m)
  return (sections.find(section => section.startsWith('## ')) ?? '').trim()
}

/** The notes of the next version, and the command that creates it. */
async function readNextVersion() {
  const written = firstSection(await readFile('CHANGELOG.md', 'utf8'))
  const writtenVersion = written.match(/^## \[(\d+\.\d+\.\d+)\]/)?.[1]
  if (writtenVersion && !read(`git tag --list v${writtenVersion}`)) {
    // Without the script `version`, which would add the section again
    return {
      notes: written,
      command: `npm version ${writtenVersion} --ignore-scripts`,
    }
  }

  const notes = firstSection(
    read(
      'pnpm exec conventional-changelog -n scripts/changelog.config.mjs -u --stdout'
    )
  )
  if (notes.includes('\n### ⚠ BREAKING CHANGES')) {
    return { notes, command: 'npm version major' }
  }
  if (notes.includes('\n### Features')) {
    return { notes, command: 'npm version minor' }
  }
  if (notes.includes('\n### ')) return { notes, command: 'npm version patch' }
  throw new Error(
    'No commit since the last version goes in the changelog, so there is no release'
  )
}

async function main() {
  const packageJson = JSON.parse(await readFile('package.json', 'utf8'))
  let nextVersion

  // The fast checks go first
  const steps = {
    Git: checkGit,
    'npm account': checkNpmAccount,
    Dependencies: () => run('pnpm install --frozen-lockfile'),
    Changelog: async () => {
      nextVersion = await readNextVersion()
      console.log('There are notes for a new version')
    },
    // It also checks the types, and deletes the files of older builds
    Build: () => run('pnpm build'),
    'Files of the package': () => checkPackageFiles(packageJson),
    // All the tests, on the built code
    Tests: () => run('pnpm test:coverage'),
  }
  for (const [name, check] of Object.entries(steps)) {
    console.log(`\n=== ${name}`)
    await check()
  }

  const { notes, command } = nextVersion
  console.log(
    `\n=== Ready. These are the notes of the new version:\n\n${notes}`
  )
  console.log(
    `\n=== To create the version and publish it:\n\n${command}\npnpm publish\n`
  )
}

main().catch(error => {
  console.error(`\nNot ready. ${error.message}`)
  process.exit(1)
})
