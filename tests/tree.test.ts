import type { TLACase } from '@orkestrel/test'
import {
	appendMatrixConflict,
	buildMatrixSubjects,
	dropMatrixRow,
	executeScenarios,
	filterMatrixDistinct,
	filterMatrixRows,
	renderTLAFindings,
	replaceMatrixOutcome,
	replaceMatrixRow,
	replaceMatrixWhy,
	scanMatrix,
	scanMatrixCases,
	scanMatrixIdle,
	scanMatrixSilent,
	scanMatrixSpoken,
	scanMatrixTransitions,
	scanMatrixUnlisted,
} from '@orkestrel/test'
import {
	listMatrices,
	listTLASpecs,
	readMatrices,
	readMatrix,
	readTLASpec,
	scanTLA,
	scanTLACitations,
} from '@orkestrel/test/server'
import * as tla from 'tla'
import { describe, expect, it } from 'vitest'
import {
	buildJunctionMatrixCases,
	buildLifecycleMatrixCases,
	buildLifecycleMatrixScenarios,
	buildResolutionMatrixCases,
	createLifecycleContext,
	JUNCTION_LIFECYCLE_EVENTS,
	JUNCTION_LIFECYCLE_STATES,
	JUNCTION_OPS,
	JUNCTION_PAIRS,
	JUNCTION_RELATIONS,
	JUNCTION_STORAGES,
	RESOLUTION_DETAILS,
	RESOLUTION_EXPLICITS,
	RESOLUTION_INPUTS,
} from './setup.js'
import {
	MATRICES_DIRECTORY,
	TLA_CASES,
	TLA_FIXTURES_DIRECTORY,
	WORKSPACE_ROOT,
} from './setupServer.js'

describe('decision and transition matrices', () => {
	const matrices = readMatrices(MATRICES_DIRECTORY)
	const junction = readMatrix(MATRICES_DIRECTORY, 'junction')
	const lifecycle = readMatrix(MATRICES_DIRECTORY, 'lifecycle')
	const resolution = readMatrix(MATRICES_DIRECTORY, 'resolution')

	it('discovers exactly the declared junction, lifecycle, and resolution scopes', () => {
		expect(listMatrices(MATRICES_DIRECTORY)).toEqual(['junction', 'lifecycle', 'resolution'])
		expect(matrices.map((matrix) => matrix.scope)).toEqual(['junction', 'lifecycle', 'resolution'])
	})

	it('keeps all three matrices structurally sound and conflict-free', () => {
		expect(scanMatrix(resolution)).toEqual([])
		expect(scanMatrix(junction)).toEqual([])
		expect(scanMatrix(lifecycle)).toEqual([])
	})

	it('verifies complete resolution coverage across live resolveRelation inputs', () => {
		const cases = filterMatrixDistinct(buildResolutionMatrixCases())
		const subjects = cases.map((entry) => entry.subject)

		expect(scanMatrixUnlisted(resolution, 'input', RESOLUTION_INPUTS)).toEqual([])
		expect(scanMatrixUnlisted(resolution, 'explicit', RESOLUTION_EXPLICITS)).toEqual([])
		expect(scanMatrixUnlisted(resolution, 'detail', RESOLUTION_DETAILS)).toEqual([])
		expect(scanMatrixCases(resolution, cases, 'today')).toEqual([])
		expect(scanMatrixSilent(resolution, subjects, 'outcome', 'today')).toEqual([])
		expect(scanMatrixSilent(resolution, subjects, 'relationship', 'today')).toEqual([])
		expect(scanMatrixIdle(resolution, subjects, 'today')).toEqual([])
		expect(
			scanMatrixSpoken(resolution, [
				[/\bthrough\b/iu, ['explicit', 'detail']],
				[/\bmorph\b/iu, ['explicit', 'detail']],
			]),
		).toEqual([])
	})

	it('verifies complete junction coverage across live Repository runs', async () => {
		const cases = filterMatrixDistinct(await buildJunctionMatrixCases())
		const subjects = buildMatrixSubjects({
			op: JUNCTION_OPS,
			relation: JUNCTION_RELATIONS,
			pair: JUNCTION_PAIRS,
			storage: JUNCTION_STORAGES,
		})

		expect(scanMatrixUnlisted(junction, 'op', JUNCTION_OPS)).toEqual([])
		expect(scanMatrixUnlisted(junction, 'relation', JUNCTION_RELATIONS)).toEqual([])
		expect(scanMatrixUnlisted(junction, 'pair', JUNCTION_PAIRS)).toEqual([])
		expect(scanMatrixUnlisted(junction, 'storage', JUNCTION_STORAGES)).toEqual([])
		expect(scanMatrixCases(junction, cases, 'today')).toEqual([])
		expect(scanMatrixSilent(junction, subjects, 'outcome', 'today')).toEqual([])
		expect(scanMatrixSilent(junction, subjects, 'code', 'today')).toEqual([])
		expect(scanMatrixSilent(junction, subjects, 'emitted', 'today')).toEqual([])
		expect(scanMatrixIdle(junction, subjects, 'today')).toEqual([])
		expect(
			scanMatrixSpoken(junction, [
				[/\bCONFLICT\b/u, ['op', 'pair', 'storage']],
				[/\bnon-through\b/iu, ['relation']],
			]),
		).toEqual([])
	})

	it('verifies the junction lifecycle transition model and drives every StateScenario', async () => {
		const cases = filterMatrixDistinct(await buildLifecycleMatrixCases())
		const subjects = buildMatrixSubjects({
			from: JUNCTION_LIFECYCLE_STATES,
			event: JUNCTION_LIFECYCLE_EVENTS,
		})

		expect(
			scanMatrixTransitions(lifecycle, {
				states: JUNCTION_LIFECYCLE_STATES,
				events: JUNCTION_LIFECYCLE_EVENTS,
				initial: ['unlinked'],
			}),
		).toEqual([])
		expect(scanMatrixUnlisted(lifecycle, 'from', JUNCTION_LIFECYCLE_STATES)).toEqual([])
		expect(scanMatrixUnlisted(lifecycle, 'event', JUNCTION_LIFECYCLE_EVENTS)).toEqual([])
		expect(scanMatrixCases(lifecycle, cases, 'today')).toEqual([])
		expect(scanMatrixSilent(lifecycle, subjects, 'to', 'today')).toEqual([])
		expect(scanMatrixSilent(lifecycle, subjects, 'outcome', 'today')).toEqual([])
		expect(scanMatrixSilent(lifecycle, subjects, 'emitted', 'today')).toEqual([])
		expect(scanMatrixIdle(lifecycle, subjects, 'today')).toEqual([])
		expect(scanMatrixSpoken(lifecycle, [[/\blinked\b/iu, ['from', 'event']]])).toEqual([])

		await executeScenarios(buildLifecycleMatrixScenarios(), createLifecycleContext)
	})

	it('catches planted matrix faults across structure, completeness, transitions, and cases', async () => {
		const resolutionCases = filterMatrixDistinct(buildResolutionMatrixCases())
		const droppedResolution = dropMatrixRow(resolution, 'resolution-5')
		expect(scanMatrixCases(droppedResolution, resolutionCases, 'today').length).toBeGreaterThan(0)
		expect(
			scanMatrixSilent(
				droppedResolution,
				resolutionCases.map((entry) => entry.subject),
				'outcome',
				'today',
			).length,
		).toBeGreaterThan(0)

		const conflicted = appendMatrixConflict(junction, 'junction-4', 'emitted', 'no')
		expect(scanMatrix(conflicted).some((finding) => finding.rule === 'conflict')).toBe(true)

		const flipped = replaceMatrixOutcome(junction, 'junction-1', 'code', 'NOT_THROUGH')
		expect(
			scanMatrixCases(flipped, await buildJunctionMatrixCases(), 'today').length,
		).toBeGreaterThan(0)

		const filtered = filterMatrixRows(lifecycle, (row) => row.id !== 'lifecycle-3')
		expect(
			scanMatrixTransitions(filtered, {
				states: JUNCTION_LIFECYCLE_STATES,
				events: JUNCTION_LIFECYCLE_EVENTS,
				initial: ['unlinked'],
			}).length,
		).toBeGreaterThan(0)

		const wrongTarget = replaceMatrixOutcome(lifecycle, 'lifecycle-3', 'to', 'linked')
		expect(
			scanMatrixCases(wrongTarget, await buildLifecycleMatrixCases(), 'today').length,
		).toBeGreaterThan(0)

		const ungrounded = replaceMatrixWhy(
			replaceMatrixRow(lifecycle, 'lifecycle-1', (row) => ({
				...row,
				checks: row.checks.filter((check) => check.field !== 'event'),
			})),
			'lifecycle-1',
			'Linking creates the junction row.',
		)
		expect(scanMatrixSpoken(ungrounded, [[/\bLinking\b/u, ['event']]]).length).toBeGreaterThan(0)
	})
})

describe('TLA-ts concurrency models', () => {
	it('lists every tracked TLA-ts specification 1:1 with TLA_CASES', () => {
		const names = TLA_CASES.map((entry: TLACase) => entry.name)
		expect(listTLASpecs(TLA_FIXTURES_DIRECTORY)).toStrictEqual(
			names.toSorted((left, right) => left.localeCompare(right, 'en')),
		)
	})

	it.for(TLA_CASES)(
		'verifies $name TLA-ts model and negative controls',
		{ timeout: 60_000 },
		async (entry) => {
			const source = readTLASpec(TLA_FIXTURES_DIRECTORY, entry.name)
			expect(renderTLAFindings(scanTLACitations(WORKSPACE_ROOT, entry, source))).toBe('')
			const result = await scanTLA(tla, entry, source)
			expect(renderTLAFindings(result.findings)).toBe('')
			expect(result.distinct).toBeGreaterThan(0)
		},
	)
})
