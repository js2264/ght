/**
 * A manual workflow's inputs, read from its own file (SPECS §3.8): what the
 * dialog that starts it asks for. Read once, when the dialog opens, with one
 * GraphQL query for the file at the default branch.
 */

import { parse } from 'yaml'
import type { WorkflowInput } from '../model'

export const WORKFLOW_FILE_QUERY = /* GraphQL */ `
  query WorkflowFile($owner: String!, $name: String!, $expression: String!) {
    repository(owner: $owner, name: $name) {
      object(expression: $expression) { ... on Blob { text } }
    }
  }
`

function obj(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

const TYPES: Array<WorkflowInput['type']> = ['string', 'boolean', 'choice', 'number', 'environment']

/**
 * The inputs of a workflow file's `workflow_dispatch`, or `null` when it has
 * none — it cannot be started by hand. `on` may be a word, a list or a map;
 * a YAML 1.1 reader takes a bare `on` for `true`, so that key counts too.
 */
export function dispatchInputs(text: string): WorkflowInput[] | null {
  let doc: unknown
  try {
    doc = parse(text)
  } catch {
    return null
  }
  const root = obj(doc)
  const on = root['on'] ?? root['true']
  if (on === 'workflow_dispatch') return []
  if (Array.isArray(on)) return on.includes('workflow_dispatch') ? [] : null
  const triggers = obj(on)
  if (!('workflow_dispatch' in triggers)) return null
  const inputs = obj(obj(triggers['workflow_dispatch'])['inputs'])
  return Object.entries(inputs).map(([name, value]): WorkflowInput => {
    const input = obj(value)
    const type = TYPES.includes(input['type'] as WorkflowInput['type']) ? (input['type'] as WorkflowInput['type']) : 'string'
    const fallback = input['default']
    return {
      name,
      description: typeof input['description'] === 'string' ? input['description'] : '',
      required: input['required'] === true,
      type,
      default: fallback === undefined || fallback === null ? '' : String(fallback),
      options: Array.isArray(input['options']) ? input['options'].map(String) : [],
    }
  })
}
