import { useSyncExternalStore } from 'react';

/**
 * Which college a super administrator is working on. It is a UI choice only (the
 * server checks every request): kept for this browser tab in sessionStorage and sent
 * by the API client as X-Institution-ID. College administrators never need it.
 */
const KEY = 'educonnect.staff.institution';
const listeners = new Set<() => void>();

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

let current: string | null = storage()?.getItem(KEY) ?? null;

export function getInstitutionScope(): string | null {
  return current;
}

export function setInstitutionScope(id: string | null): void {
  if (id === current) return;
  current = id;
  if (id) storage()?.setItem(KEY, id);
  else storage()?.removeItem(KEY);
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useInstitutionScope(): string | null {
  return useSyncExternalStore(subscribe, getInstitutionScope, getInstitutionScope);
}
