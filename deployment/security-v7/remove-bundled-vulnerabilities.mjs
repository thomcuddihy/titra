import { cp, readdir, readFile, rm } from 'node:fs/promises'
import { resolve } from 'node:path'

// Meteor packages may embed older dependencies that ignore root overrides.
// Replace vulnerable server copies at their original module paths.
// Root qs is pinned at 6.17.2.
const floors = new Map([
  ['qs', '6.17.2'],
  ['semver', '7.8.6'],
  ['cross-spawn', '7.1.2'],
  ['tmp', '0.2.7'],
])

function compareVersions(left, right) {
  const a = left.split(/[.+-]/u).map((part) => Number.parseInt(part, 10) || 0)
  const b = right.split(/[.+-]/u).map((part) => Number.parseInt(part, 10) || 0)
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    if ((a[index] || 0) !== (b[index] || 0)) return (a[index] || 0) - (b[index] || 0)
  }
  return 0
}

async function removeKnownVulnerablePackages(root, replacementRoot) {
  const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
  await Promise.all(entries.map(async (entry) => {
    if (!entry.isDirectory()) return
    const directory = resolve(root, entry.name)
    const metadata = await readFile(resolve(directory, 'package.json'), 'utf8')
      .then(JSON.parse)
      .catch(() => null)
    const floor = floors.get(metadata?.name)
    if (floor && compareVersions(metadata.version || '0', floor) < 0) {
      await rm(directory, { recursive: true, force: true })
      if (replacementRoot) {
        // These two pins live in the server root, outside Meteor's npm tree.
        const root = ['semver', 'cross-spawn'].includes(metadata.name)
          ? resolve(replacementRoot, '../../node_modules') : replacementRoot
        const source = resolve(root, metadata.name)
        const pinned = JSON.parse(await readFile(resolve(source, 'package.json'), 'utf8'))
        if (pinned.name !== metadata.name || compareVersions(pinned.version, floor) < 0) {
          throw new Error('Invalid runtime replacement for ' + metadata.name)
        }
        await cp(source, directory, { recursive: true })
      }
      return
    }
    await removeKnownVulnerablePackages(directory, replacementRoot)
  }))
}

const scanRoot = process.argv[2]
  || new URL('../../node_modules/meteor-node-stubs/', import.meta.url).pathname
const replacementRoot = process.argv[3]

await removeKnownVulnerablePackages(scanRoot, replacementRoot)
