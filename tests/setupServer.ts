import type { TLACase } from '@orkestrel/test'
import type { DistributionStage } from './setupDistribution.js'
import { resolveRoot } from '@orkestrel/test'
import { cpSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
	readDistributionOutput,
	runDistributionNode,
	writeDistributionFile,
} from './setupDistribution.js'

/** Resolves the repository root from this setup module. */
export const WORKSPACE_ROOT = fileURLToPath(resolveRoot(import.meta))

/** Locates the directory holding tracked Markdown decision and transition matrices. */
export const MATRICES_DIRECTORY = join(WORKSPACE_ROOT, 'tests', 'fixtures', 'matrices')

/** Locates the directory holding tracked TLA-ts concurrency specifications. */
export const TLA_FIXTURES_DIRECTORY = join(WORKSPACE_ROOT, 'tests', 'fixtures', 'tla')

/** Lists the bounded TLA-ts specifications and planted negative controls for `Repository`. */
export const TLA_CASES: readonly TLACase[] = Object.freeze([
	Object.freeze({
		name: 'loadAbortEmit',
		subjects: Object.freeze(['src/core/Repository.ts']),
		deadlock: false,
		invariants: Object.freeze([
			'noMissResolveAfterAbort',
			'noLoadEmitAfterAbort',
			'noSecondRelationAfterAbort',
		]),
		states: 256,
		controls: Object.freeze([
			Object.freeze({
				target: 'noMissResolveAfterAbort',
				from: "export function finishBaseRead(): void {\n\tif (state.phase !== 'baseRead') return\n\tif (state.signal === 'aborted') {\n\t\tstate.phase = 'aborted'\n\t\treturn\n\t}",
				to: "export function finishBaseRead(): void {\n\tif (state.phase !== 'baseRead') return",
			}),
			Object.freeze({
				target: 'noLoadEmitAfterAbort',
				from: "export function finishRel1Read(): void {\n\tif (state.phase !== 'rel1Read') return\n\tif (state.signal === 'aborted') {\n\t\tstate.phase = 'aborted'\n\t\treturn\n\t}",
				to: "export function finishRel1Read(): void {\n\tif (state.phase !== 'rel1Read') return",
			}),
			Object.freeze({
				target: 'noSecondRelationAfterAbort',
				from: "export function startRel2Read(): void {\n\tif (state.phase !== 'rel1Done') return\n\tif (state.signal === 'aborted') {\n\t\tstate.phase = 'aborted'\n\t\treturn\n\t}",
				to: "export function startRel2Read(): void {\n\tif (state.phase !== 'rel1Done') return",
			}),
		]),
	}),
	Object.freeze({
		name: 'linkConflictRace',
		subjects: Object.freeze(['src/core/Repository.ts']),
		deadlock: false,
		invariants: Object.freeze([
			'atMostOneLinkEmitPerInsert',
			'noSilentSwallowOfScopeConflict',
			'noUnlinkEmitWhenAbsent',
		]),
		states: 256,
		controls: Object.freeze([
			Object.freeze({
				target: 'atMostOneLinkEmitPerInsert',
				from: "export function w0RecheckAfterConflict(): void {\n\tif (state.w0 !== 'conflictSeen') return\n\tif (state.junction === 'present') {\n\t\tstate.w0SwallowAtJunction = state.junction\n\t\tstate.w0 = 'done'\n\t\treturn\n\t}",
				to: "export function w0RecheckAfterConflict(): void {\n\tif (state.w0 !== 'conflictSeen') return\n\tif (state.junction === 'present') {\n\t\tstate.linkEmits = state.linkEmits + 1\n\t\tstate.w0SwallowAtJunction = state.junction\n\t\tstate.w0 = 'done'\n\t\treturn\n\t}",
			}),
			Object.freeze({
				target: 'noSilentSwallowOfScopeConflict',
				from: "\tif (state.junction === 'present') {\n\t\tstate.w0SwallowAtJunction = state.junction\n\t\tstate.w0 = 'done'\n\t\treturn\n\t}",
				to: "\tstate.w0SwallowAtJunction = state.junction\n\tstate.w0 = 'done'\n\treturn",
			}),
			Object.freeze({
				target: 'noUnlinkEmitWhenAbsent',
				from: "\tif (state.junction === 'present') {\n\t\tstate.unlinkEmitAtJunction = state.junction\n\t\tstate.junction = 'absent'\n\t\treturn\n\t}",
				to: "\tstate.unlinkEmitAtJunction = state.junction\n\tstate.junction = 'absent'\n\treturn",
			}),
		]),
	}),
])

/**
 * Verifies that `RelationError` and `isRelationError` recognize branded errors across ESM, CJS,
 * and a duplicated installed package copy while rejecting lookalikes, proxies, and bare objects.
 */
export function checkBrandedErrorsAcrossCopies(
	stage: Pick<DistributionStage, 'installed' | 'consumer'>,
): { readonly status: number | null; readonly output: string } {
	const copy = join(stage.consumer, 'node_modules', '@orkestrel', 'relation-copy')
	cpSync(stage.installed, copy, { recursive: true })
	const driver = join(stage.consumer, 'errors.mjs')
	writeDistributionFile(
		driver,
		`import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
const require = createRequire(import.meta.url)
const copies = [await import('@orkestrel/relation'), require('@orkestrel/relation'), await import(pathToFileURL(process.argv[2]).href)]
assert.equal(new Set(copies.map((entry) => entry.RelationError)).size, copies.length)
for (const producer of copies) {
	const error = new producer.RelationError('INVALID', 'failure', { pass: 'gate' })
	class Derived extends producer.RelationError {
		constructor() { super('INVALID', 'subclass'); this.name = 'Derived' }
	}
	const key = Symbol.for('@orkestrel/relation.RelationError')
	const descriptor = Object.getOwnPropertyDescriptor(error, key)
	assert.equal(descriptor?.value, error)
	assert.equal(descriptor?.enumerable, false)
	assert.equal(descriptor?.writable, false)
	for (const consumer of copies) {
		assert.equal(consumer.isRelationError(error), true)
		assert.equal(consumer.isRelationError(new Derived()), true)
		assert.equal(consumer.isRelationError(Object.assign(new Error('look-alike'), { code: 'INVALID' })), false)
		assert.equal(consumer.isRelationError(new Proxy(error, {})), false)
		assert.equal(consumer.isRelationError({ [key]: error }), false)
	}
}
`,
	)
	const result = runDistributionNode(
		[driver, join(copy, 'dist', 'src', 'core', 'index.js')],
		stage.consumer,
	)
	return { status: result.status, output: readDistributionOutput(result) }
}
