/**
 * The rules of the changelog. They are the ones of Conventional Commits, but
 * every type of commit is included: the preset leaves out most of them.
 * RELEASING.md explains the rest.
 */
import createPreset from 'conventional-changelog-conventionalcommits'

/**
 * The types of commit of each section, in the order of the changelog. The other
 * types are not included.
 */
const SECTIONS = {
  Features: ['feat', 'feature'],
  'Bug Fixes': ['fix'],
  'Performance Improvements': ['perf'],
  Reverts: ['revert'],
  'Code Refactoring': ['ref', 'refactor'],
  Documentation: ['doc', 'docs'],
  Tests: ['test'],
  'Build System': ['build'],
  'Continuous Integration': ['ci'],
  'Miscellaneous Chores': ['chore'],
  Styles: ['style'],
}

const types = Object.entries(SECTIONS).flatMap(([section, names]) =>
  names.map(type => ({ type, section }))
)

export default createPreset({ types })
