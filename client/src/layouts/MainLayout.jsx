import React, { useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { User, Moon, Sun, Menu, X } from 'lucide-react';

const NAV_ITEMS = [
  { to: '/', label: 'Dashboard' },
  { to: '/thermal-detection', label: 'Thermal Detection' },
  { to: '/building-damage', label: 'Building Damage' },
  { to: '/history', label: 'History' }
];

const MainLayout = ({ children }) => {
  const [theme, setTheme] = useState(() => localStorage.getItem('theme') || 'light');
  const [openMenuRoute, setOpenMenuRoute] = useState(null);
  const location = useLocation();
  const routeKey = `${location.pathname}${location.search}`;
  const isMobileMenuOpen = openMenuRoute === routeKey;

  useEffect(() => {
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    localStorage.setItem('theme', theme);
  }, [theme]);

  useEffect(() => {
    if (!isMobileMenuOpen) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setOpenMenuRoute(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isMobileMenuOpen]);

  const toggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  return (
    <div className="min-h-screen bg-bg-deep text-text-main font-sans selection:bg-brand/25 transition-colors duration-200 flex flex-col">
      <nav className="border-b border-border-dark bg-bg-charcoal sticky top-0 z-40 transition-colors duration-200 print:hidden">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-14 gap-4">
            {/* Left Brand Area + Desktop Links */}
            <div className="flex items-center gap-4 sm:gap-6 min-w-0">
              <NavLink to="/" end className="flex items-center gap-2.5 min-w-0">
                <img
                  src="/logo.jpg"
                  alt="AI Disaster Intelligence"
                  className="w-7 h-7 rounded shrink-0 object-cover border border-border-dark"
                />
                <div className="flex flex-col leading-tight min-w-0">
                  <span className="text-[12px] sm:text-[13px] font-semibold tracking-tight text-text-main uppercase truncate">
                    AI Disaster Intelligence
                  </span>
                  <span className="hidden sm:block text-[9px] text-text-muted uppercase tracking-widest">
                    Emergency Analysis Platform
                  </span>
                </div>
              </NavLink>

              <div className="hidden lg:flex items-center space-x-1 ml-2 border-l border-border-dark pl-4 h-8">
                {NAV_ITEMS.map((item) => (
                  <NavItem key={item.to} to={item.to} label={item.label} />
                ))}
              </div>
            </div>

            {/* Right Status & Controls */}
            <div className="flex items-center gap-2 sm:gap-3 shrink-0">
              <div className="hidden md:flex items-center gap-2 text-xs text-text-muted">
                <span>System Status</span>
                <span className="flex items-center gap-1.5 text-brand font-medium">
                  <span className="w-1.5 h-1.5 rounded-full bg-brand"></span> Operational
                </span>
              </div>

              <div className="w-px h-4 bg-border-dark hidden md:block"></div>

              <button
                type="button"
                onClick={toggleTheme}
                className="text-text-sec hover:text-text-main transition-colors p-2 rounded-md hover:bg-bg-surface border border-transparent hover:border-border-dark"
                title={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
                aria-label="Toggle Theme"
              >
                {theme === 'dark' ? <Sun className="w-4 h-4 text-brand" /> : <Moon className="w-4 h-4 text-text-sec" />}
              </button>

              <div
                className="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-bg-surface border border-border-dark text-[12px] text-text-sec"
                title="Operator Workspace"
              >
                <User className="w-3.5 h-3.5 text-brand" />
                <span className="hidden xl:inline font-medium text-text-main">Operator</span>
              </div>

              <button
                type="button"
                onClick={() => setOpenMenuRoute((prev) => (prev === routeKey ? null : routeKey))}
                className="lg:hidden text-text-sec hover:text-text-main transition-colors p-2 rounded-md hover:bg-bg-surface border border-border-dark"
                aria-expanded={isMobileMenuOpen}
                aria-label="Toggle navigation menu"
              >
                {isMobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
              </button>
            </div>
          </div>
        </div>

        {/* Mobile Navigation Dropdown */}
        {isMobileMenuOpen && (
          <div className="lg:hidden border-t border-border-dark bg-bg-charcoal">
            <div className="px-4 pt-2 pb-4 space-y-1">
              {NAV_ITEMS.map((item) => (
                <MobileNavItem key={item.to} to={item.to} label={item.label} />
              ))}
            </div>
            <div className="px-4 py-3 border-t border-border-dark flex items-center justify-between md:hidden text-xs text-text-muted">
              <span>System Status</span>
              <span className="flex items-center gap-1.5 text-brand font-medium">
                <span className="w-1.5 h-1.5 rounded-full bg-brand"></span> Operational
              </span>
            </div>
          </div>
        )}
      </nav>

      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 print:p-0">
        {children}
      </main>
    </div>
  );
};

const NavItem = ({ to, label }) => (
  <NavLink
    to={to}
    end={to === '/'}
    className={({ isActive }) => `
      px-3 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap
      ${isActive ? 'bg-brand-soft text-brand font-semibold' : 'text-text-sec hover:text-text-main hover:bg-bg-surface'}
    `}
  >
    {label}
  </NavLink>
);

const MobileNavItem = ({ to, label }) => (
  <NavLink
    to={to}
    end={to === '/'}
    className={({ isActive }) => `
      block px-3 py-2.5 rounded-md text-sm font-medium transition-colors
      ${isActive ? 'bg-brand-soft text-brand font-semibold' : 'text-text-sec hover:text-text-main hover:bg-bg-surface'}
    `}
  >
    {label}
  </NavLink>
);

export default MainLayout;
