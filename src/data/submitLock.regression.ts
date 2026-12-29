import { createSubmitLock, createSubmitLockMap } from '../lib/submitLock'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

const lock = createSubmitLock()
assert(!lock.locked && lock.acquire() && lock.locked, 'the production lock must acquire once and expose its state')
assert(!lock.acquire(), 'the production lock must reject a duplicate acquisition')
lock.release()
assert(!lock.locked && lock.acquire(), 'the production lock must be reusable after release')
lock.release()

const locks = createSubmitLockMap()
assert(locks.get('one') === locks.get('one') && locks.get('one') !== locks.get('two'), 'production lock maps must keep stable independent locks per key')

console.log('submitLock regression passed')
