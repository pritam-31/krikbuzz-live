/** Auth context: JWT in memory + localStorage, login/signup, protected routes. */
import { createContext, useContext, useMemo, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import api from '../api.js';

const TOKEN_KEY = 'krikbuzz-token';

function decodeJwt(token) {
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return { id: payload.userId, role: payload.role || 'fan', exp: payload.exp };
  } catch {
    return null;
  }
}

const initialToken = typeof window !== 'undefined' ? localStorage.getItem(TOKEN_KEY) : null;
const PROFILE_KEY = 'krikbuzz-profile';
const initialProfile = (() => {
  try { return typeof window !== 'undefined' ? JSON.parse(localStorage.getItem(PROFILE_KEY) || 'null') : null; }
  catch { return null; }
})();
const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [token, setTokenState] = useState(initialToken);
  const [profile, setProfile] = useState(initialProfile);

  const value = useMemo(() => {
    const activeToken = token || (typeof window !== 'undefined' ? localStorage.getItem(TOKEN_KEY) : null);
    const claims = activeToken ? decodeJwt(activeToken) : null;
    const isAuthenticated = Boolean(claims && claims.exp * 1000 > Date.now());

    const persist = (newToken) => {
      localStorage.setItem(TOKEN_KEY, newToken);
      setTokenState(newToken);
    };
    const persistProfile = (nextProfile) => {
      if (nextProfile) localStorage.setItem(PROFILE_KEY, JSON.stringify(nextProfile));
      setProfile(nextProfile || null);
    };

    const authError = (err, fallback) => {
      if (err?.code === 'ERR_NETWORK' || (!err?.response && err?.message === 'Network Error')) {
        return 'Network error — could not reach the server. Check your connection.';
      }
      if (err?.code === 'ECONNABORTED') return 'Request timed out. Please try again.';
      return err?.response?.data?.error || fallback;
    };

    const login = async (credentials) => {
      try {
        const { data } = await api.post('/api/auth/login', credentials);
        persist(data.token);
        persistProfile(data.user);
        return { success: true, user: data.user };
      } catch (err) {
        return { success: false, error: authError(err, 'Login failed') };
      }
    };

    const signup = async (credentials) => {
      try {
        const { data } = await api.post('/api/auth/signup', credentials);
        persist(data.token);
        persistProfile(data.user);
        return { success: true, user: data.user };
      } catch (err) {
        return { success: false, error: authError(err, 'Signup failed') };
      }
    };

    const logout = () => {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(PROFILE_KEY);
      setTokenState(null);
      setProfile(null);
    };

    return {
      token,
      user: claims,
      profile,
      setProfile: persistProfile,
      isAuthenticated,
      role: claims?.role || 'fan',
      login,
      signup,
      logout,
      getAuthHeaders: () => (token ? { Authorization: `Bearer ${token}` } : {}),
    };
  }, [token, profile]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

/** Protect a page. Unauthenticated users go to /auth with a return path. */
export function withAuth(Component) {
  return function Protected(props) {
    const { isAuthenticated } = useAuth();
    const location = useLocation();
    if (!isAuthenticated) {
      return <Navigate to="/auth" replace state={{ from: location.pathname }} />;
    }
    return <Component {...props} />;
  };
}

/** Auth page route: keep it accessible so users can view/switch login & signup. */
export function PublicRoute({ children }) {
  return children;
}

export default AuthContext;
