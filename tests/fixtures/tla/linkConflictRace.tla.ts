// Traces: src/core/Repository.ts:213-242

interface LinkConflictRaceState {
	junction: 'absent' | 'present'
	scopeBusy: boolean
	w0: 'idle' | 'needsAdd' | 'conflictSeen' | 'done' | 'rethrow'
	w1: 'idle' | 'needsAdd' | 'conflictSeen' | 'done' | 'rethrow'
	unlinkDone: boolean
	inserts: number
	linkEmits: number
	w0SwallowAtJunction: 'none' | 'absent' | 'present'
	unlinkEmitAtJunction: 'none' | 'absent' | 'present'
}

const state: LinkConflictRaceState = {
	junction: 'absent',
	scopeBusy: false,
	w0: 'idle',
	w1: 'idle',
	unlinkDone: false,
	inserts: 0,
	linkEmits: 0,
	w0SwallowAtJunction: 'none',
	unlinkEmitAtJunction: 'none',
}

export function toggleScopeBusy(): void {
	state.scopeBusy = !state.scopeBusy
}

export function w0CheckHas(): void {
	if (state.w0 !== 'idle') return
	if (state.junction === 'present') {
		state.w0 = 'done'
		return
	}
	state.w0 = 'needsAdd'
}

export function w1CheckHas(): void {
	if (state.w1 !== 'idle') return
	if (state.junction === 'present') {
		state.w1 = 'done'
		return
	}
	state.w1 = 'needsAdd'
}

export function w0Add(): void {
	if (state.w0 !== 'needsAdd') return
	if (state.junction === 'present' || state.scopeBusy) {
		state.w0 = 'conflictSeen'
		return
	}
	state.junction = 'present'
	state.inserts = state.inserts + 1
	state.linkEmits = state.linkEmits + 1
	state.w0 = 'done'
}

export function w1Add(): void {
	if (state.w1 !== 'needsAdd') return
	if (state.junction === 'present' || state.scopeBusy) {
		state.w1 = 'conflictSeen'
		return
	}
	state.junction = 'present'
	state.inserts = state.inserts + 1
	state.linkEmits = state.linkEmits + 1
	state.w1 = 'done'
}

export function w0RecheckAfterConflict(): void {
	if (state.w0 !== 'conflictSeen') return
	if (state.junction === 'present') {
		state.w0SwallowAtJunction = state.junction
		state.w0 = 'done'
		return
	}
	state.w0 = 'rethrow'
}

export function w1RecheckAfterConflict(): void {
	if (state.w1 !== 'conflictSeen') return
	if (state.junction === 'present') {
		state.w1 = 'done'
		return
	}
	state.w1 = 'rethrow'
}

export function unlinkPair(): void {
	if (state.unlinkDone) return
	state.unlinkDone = true
	if (state.junction === 'present') {
		state.unlinkEmitAtJunction = state.junction
		state.junction = 'absent'
		return
	}
}

export function atMostOneLinkEmitPerInsert(): boolean {
	return state.linkEmits <= state.inserts
}

export function noSilentSwallowOfScopeConflict(): boolean {
	return state.w0SwallowAtJunction !== 'absent'
}

export function noUnlinkEmitWhenAbsent(): boolean {
	return state.unlinkEmitAtJunction !== 'absent'
}
