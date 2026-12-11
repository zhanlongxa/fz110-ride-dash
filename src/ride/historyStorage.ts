import { summarizeRide, type RideRecord, type RideSummary } from './history'

export interface RideStorage {
  list(): Promise<RideSummary[]>
  get(id: string): Promise<RideRecord | undefined>
  checkpoint(record: RideRecord): Promise<void>
  save(record: RideRecord): Promise<void>
  recover(): Promise<RideRecord | undefined>
  remove(id: string): Promise<void>
}

export function createRideStorage(): RideStorage {
  let connection: Promise<IDBDatabase> | null = null
  function open() {
    return connection ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('fz110.ride.archive.v1', 1)
      request.onupgradeneeded = () => {
        const db = request.result
        db.createObjectStore('rides', { keyPath: 'id' })
        db.createObjectStore('summaries', { keyPath: 'id' })
        db.createObjectStore('active')
      }
      request.onsuccess = () => {
        request.result.onversionchange = () => { request.result.close(); connection = null }
        resolve(request.result)
      }
      request.onerror = () => { connection = null; reject(request.error) }
      request.onblocked = () => { connection = null; reject(new Error('请关闭其他旧版仪表页面后重试')) }
    })
  }
  async function read<T>(store: string, key?: IDBValidKey): Promise<T> {
    const db = await open()
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store)
      const request = key === undefined ? tx.objectStore(store).getAll() : tx.objectStore(store).get(key)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  }
  async function write(stores: string[], action: (tx: IDBTransaction) => void) {
    const db = await open()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(stores, 'readwrite')
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error ?? new Error('存储已中断'))
      try { action(tx) } catch (error) { tx.abort(); reject(error) }
    })
  }
  return {
    list: async () => (await read<RideSummary[]>('summaries')).sort((a, b) => b.startedAt - a.startedAt),
    get: id => read<RideRecord | undefined>('rides', id),
    checkpoint: record => write(['active'], tx => { tx.objectStore('active').put(record, 'current') }),
    save: record => write(['rides', 'summaries', 'active'], tx => {
      tx.objectStore('rides').put(record)
      tx.objectStore('summaries').put(summarizeRide(record))
      tx.objectStore('active').delete('current')
    }),
    recover: () => read<RideRecord | undefined>('active', 'current'),
    remove: id => write(['rides', 'summaries'], tx => {
      tx.objectStore('rides').delete(id)
      tx.objectStore('summaries').delete(id)
    }),
  }
}
