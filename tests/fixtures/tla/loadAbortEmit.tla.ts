// Traces: src/core/Repository.ts:152-188
// Traces: src/core/Repository.ts:290-362
// Traces: src/core/Repository.ts:399-443

interface LoadAbortEmitState {
	signal: 'open' | 'aborted'
	phase: 'init' | 'baseRead' | 'rel1Read' | 'rel1Done' | 'rel2Read' | 'done' | 'aborted'
	baseExists: boolean
	missResolvedAtSignal: 'none' | 'open' | 'aborted'
	rel1EmitAtSignal: 'none' | 'open' | 'aborted'
	rel2StartAtSignal: 'none' | 'open' | 'aborted'
}

const state: LoadAbortEmitState = {
	signal: 'open',
	phase: 'init',
	baseExists: false,
	missResolvedAtSignal: 'none',
	rel1EmitAtSignal: 'none',
	rel2StartAtSignal: 'none',
}

export function abortSignal(): void {
	if (state.signal === 'aborted' || state.phase === 'done' || state.phase === 'aborted') return
	state.signal = 'aborted'
}

export function startLoad(mode: 'present' | 'missing'): void {
	if (state.phase !== 'init') return
	if (state.signal === 'aborted') {
		state.phase = 'aborted'
		return
	}
	state.baseExists = mode === 'present'
	state.phase = 'baseRead'
}

export function finishBaseRead(): void {
	if (state.phase !== 'baseRead') return
	if (state.signal === 'aborted') {
		state.phase = 'aborted'
		return
	}
	if (!state.baseExists) {
		state.missResolvedAtSignal = state.signal
		state.phase = 'done'
		return
	}
	state.phase = 'rel1Read'
}

export function finishRel1Read(): void {
	if (state.phase !== 'rel1Read') return
	if (state.signal === 'aborted') {
		state.phase = 'aborted'
		return
	}
	state.rel1EmitAtSignal = state.signal
	state.phase = 'rel1Done'
}

export function startRel2Read(): void {
	if (state.phase !== 'rel1Done') return
	if (state.signal === 'aborted') {
		state.phase = 'aborted'
		return
	}
	state.rel2StartAtSignal = state.signal
	state.phase = 'rel2Read'
}

export function finishRel2Read(): void {
	if (state.phase !== 'rel2Read') return
	if (state.signal === 'aborted') {
		state.phase = 'aborted'
		return
	}
	state.phase = 'done'
}

export function noMissResolveAfterAbort(): boolean {
	return state.missResolvedAtSignal !== 'aborted'
}

export function noLoadEmitAfterAbort(): boolean {
	return state.rel1EmitAtSignal !== 'aborted'
}

export function noSecondRelationAfterAbort(): boolean {
	return state.rel2StartAtSignal !== 'aborted'
}
