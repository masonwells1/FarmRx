import { useEffect, useState } from 'react'

export function NetworkStatusNote() {
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine)
  useEffect(() => {
    const setConnected = () => setOnline(navigator.onLine)
    window.addEventListener('online', setConnected)
    window.addEventListener('offline', setConnected)
    return () => {
      window.removeEventListener('online', setConnected)
      window.removeEventListener('offline', setConnected)
    }
  }, [])
  return online ? null : <p className="phone-offline-note" role="status">Offline. Your unfinished form stays on this device for this session.</p>
}
