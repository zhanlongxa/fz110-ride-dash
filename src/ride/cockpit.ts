export interface CockpitState {
  locked: boolean
  movingSince: number | null
  stoppedSince: number | null
  waitForStop: boolean
}

export function createCockpitState(): CockpitState {
  return { locked: false, movingSince: null, stoppedSince: null, waitForStop: false }
}

export function updateCockpit(state: CockpitState, speed: number | null, fresh: boolean, auto: boolean, now: number) {
  if (!fresh || speed === null || !Number.isFinite(speed)) {
    state.movingSince = null
    state.stoppedSince = null
    return
  }
  if (speed < 1) {
    state.stoppedSince ??= now
    state.movingSince = null
    if (now - state.stoppedSince >= 3000) state.waitForStop = false
  } else {
    state.stoppedSince = null
    if (speed < 3 || !auto || state.waitForStop) state.movingSince = null
    else {
      state.movingSince ??= now
      if (now - state.movingSince >= 1500) state.locked = true
    }
  }
}

export function unlockCockpit(state: CockpitState) {
  state.locked = false
  state.movingSince = null
  // A deliberate exit must not immediately lock again at the next speed sample.
  state.waitForStop = true
}
