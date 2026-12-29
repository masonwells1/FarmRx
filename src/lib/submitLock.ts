export interface SubmitLock {
  acquire(): boolean
  release(): void
  readonly locked: boolean
}

export interface SubmitLockMap {
  get(key: string): SubmitLock
}

export function createSubmitLock(): SubmitLock {
  let locked = false
  return {
    acquire() {
      if (locked) return false
      locked = true
      return true
    },
    release() { locked = false },
    get locked() { return locked },
  }
}

export function createSubmitLockMap(): SubmitLockMap {
  const locks = new Map<string, SubmitLock>()
  return {
    get(key) {
      let lock = locks.get(key)
      if (!lock) {
        lock = createSubmitLock()
        locks.set(key, lock)
      }
      return lock
    },
  }
}
