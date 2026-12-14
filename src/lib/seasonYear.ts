import { createContext, useCallback, useContext } from 'react';

export const SeasonYear = createContext('');
export function seasonLabel(year: number) {
  return year + '–' + String(year + 1).slice(-2);
}
export function useYearUrl() {
  const year = useContext(SeasonYear);
  return useCallback(
    (path: string) => (year ? path + (path.includes('?') ? '&' : '?') + 'year=' + year : path),
    [year],
  );
}
