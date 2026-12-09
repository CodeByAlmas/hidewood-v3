'use client';

import React, { createContext, useContext } from 'react';

const AdminBaseContext = createContext<string>('');

/** Provides the concealed admin base path only inside the server-validated admin layout. */
export function AdminBaseProvider({ basePath, children }: { basePath: string; children: React.ReactNode }) {
  return <AdminBaseContext.Provider value={basePath}>{children}</AdminBaseContext.Provider>;
}

/** Resolves an admin sub-route (e.g. "/orders" -> "/<concealed>/orders", "" -> "/<concealed>"). */
export function useAdminHref() {
  const base = useContext(AdminBaseContext);
  return (subpath = '') => {
    const clean = subpath.startsWith('/') ? subpath : subpath ? `/${subpath}` : '';
    return `${base}${clean}` || '/';
  };
}
