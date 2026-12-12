import { useState } from 'react';

export function useScopeChange(key: unknown): boolean {
  const [previous, setPrevious] = useState(key);
  if (Object.is(key, previous)) return false;
  setPrevious(key);
  return true;
}
