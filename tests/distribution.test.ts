import {
	// These exports remain available to proofs emitted by earlier scaffold releases.
	buildDistributionCases,
	createDistributionSuite,
} from './setupDistribution.js'
import { checkBrandedErrorsAcrossCopies } from './setupServer.js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const DISTRIBUTION_SUITE = createDistributionSuite()

describe('installed package consumer', () => {
	const cases = buildDistributionCases(DISTRIBUTION_SUITE).map((row) => [row.label, row] as const)

	beforeAll(() => DISTRIBUTION_SUITE.start())

	afterAll(() => DISTRIBUTION_SUITE.destroy())

	it.for(cases)('proves the package %s', async ([, row], context) => {
		const observation = await row.observe(context)
		expect(observation.actual).toStrictEqual(observation.expected)
	})

	it('recognizes branded errors across installed copies and module formats', (context) => {
		const stage = DISTRIBUTION_SUITE.read(context)
		const result = checkBrandedErrorsAcrossCopies(stage)
		expect(result.output).toBe('')
		expect(result.status).toBe(0)
	})
})
