import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { auth } from '../mc/api';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(() => auth.me().then(d => { setUser(d.user); return d.user; }), []);

  useEffect(() => {
    refresh().catch(() => setUser(null)).finally(() => setLoading(false));
    const expired = () => setUser(null);
    window.addEventListener('voiceiq:unauthorized', expired);
    return () => window.removeEventListener('voiceiq:unauthorized', expired);
  }, [refresh]);

  const login = async (email, password) => {
    const d = await auth.login(email, password);
    setUser(d.user);
    return d.user;
  };
  const logout = async () => { try { await auth.logout(); } finally { setUser(null); } };
  const patchUser = patch => setUser(u => (u ? { ...u, ...patch } : u));

  return <AuthContext.Provider value={{ user, loading, login, logout, refresh, patchUser }}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
