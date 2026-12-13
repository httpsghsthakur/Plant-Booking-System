import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { RefreshCw, WifiOff } from 'lucide-react';

export function Retry({ retry = () => location.reload() }: { retry?: () => void }) {
  const hi = useTranslation().i18n.language === 'hi';
  return (
    <div role="alert" className="retry">
      <span>
        {hi ? 'जानकारी लोड नहीं हुई। कनेक्शन जाँचें।' : 'Couldn’t load this information. Check your connection.'}
      </span>
      <button onClick={retry} type="button">
        <RefreshCw size={15} />
        {hi ? 'फिर कोशिश करें' : 'Try again'}
      </button>
    </div>
  );
}
export function NetworkNotice() {
  const hi = useTranslation().i18n.language === 'hi';
  const [offline, setOffline] = useState(!navigator.onLine);
  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  return offline ? (
    <div className="retry" role="status">
      <WifiOff />
      {hi ? 'इंटरनेट से कनेक्ट करें।' : 'Offline. Reconnect to see current availability and bookings.'}
    </div>
  ) : null;
}
