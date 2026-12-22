import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { LogOut, RadioTower, Home, Wifi } from 'lucide-react';
import { useAuth } from '../auth/AuthProvider';

export function AppShell() {
  const { logout } = useAuth();
  const navigate = useNavigate();

  async function handleLogout() {
    await logout();
    navigate('/login', { replace: true });
  }

  return (
    <div className="app-frame">
      <header className="topbar">
        <div className="brand-lockup">
          <div className="brand-mark">G</div>
          <div>
            <h1>GWEN HOME</h1>
            <p>Smart Home Dashboard</p>
          </div>
        </div>
        <div className="topbar-right">
          <div className="cloud-pill"><span className="status-dot" /> CLOUD DASHBOARD</div>
          <button className="logout-button" onClick={handleLogout} title="Logout">
            <LogOut size={16} /><span>Logout</span>
          </button>
        </div>
      </header>

      <nav className="device-nav" aria-label="Devices">
        <NavLink to="/devices/portico" className={({ isActive }) => `device-nav-link ${isActive ? 'active' : ''}`}>
          <RadioTower size={17} /> Portico
        </NavLink>
        <NavLink to="/devices/room" className={({ isActive }) => `device-nav-link ${isActive ? 'active' : ''}`}>
          <Home size={17} /> Ashraq's Room
        </NavLink>
        <div className="nav-spacer" />
        <span className="nav-note"><Wifi size={14} /> Remote + local paths</span>
      </nav>

      <main className="page-content"><Outlet /></main>
      <footer className="site-footer">GWEN HOME <span>•</span> Private smart-home control</footer>
    </div>
  );
}
