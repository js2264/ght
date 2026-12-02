/**
 * The GraphQL the engine sends, checked against GitHub's published schema
 * (`@octokit/graphql-schema`). A field GitHub renames or removes fails here,
 * in CI, rather than in a window as a card that cannot read its branches —
 * and GraphQL cannot be tried from every machine the tests run on.
 */

import { validate } from '@octokit/graphql-schema'
import { describe, expect, it } from 'vitest'
import { CHECKS_QUERY, INFO_QUERY, PULLS_QUERY, REFS_QUERY, UNRELEASED_QUERY } from '../src/engine/map'
import { REMOTE_REFS_QUERY, historyQuery } from '../src/engine/remote-history'
import { WORKFLOW_FILE_QUERY } from '../src/engine/workflows'

describe('the engine’s GraphQL', () => {
  it.each([
    ['the branches and their commits', REFS_QUERY],
    ['the open and the recently closed pull requests', PULLS_QUERY],
    ['the facts and the package files', INFO_QUERY],
    ['the commits since the latest release', UNRELEASED_QUERY],
    ['a commit’s checks, one by one', CHECKS_QUERY],
    ['a manual workflow’s file', WORKFLOW_FILE_QUERY],
    ['a history’s refs, in a tab', REMOTE_REFS_QUERY],
    ['a history’s commits, in a tab', historyQuery(3)],
  ])('asks GitHub only what its schema has: %s', (_what, query) => {
    expect(validate(query).map(String)).toEqual([])
  })

  it('would be told of a field that is not there', () => {
    expect(validate('query { viewer { nope } }').length).toBeGreaterThan(0)
  })
})
