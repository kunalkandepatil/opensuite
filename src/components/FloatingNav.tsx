import React, { useEffect, useRef, useState } from 'react';
import { useLocation, Link } from 'react-router-dom';
import { NavHomeIcon, NavAboutIcon, NavSettingsIcon } from './icons/NavIcons';
import { hasPlayedEntrance } from '../utils/entranceState';

export const FloatingNav: React.FC = () => {
  const location = useLocation();
  const containerRef = useRef<HTMLDivElement>(null);
  const [indicatorStyle, setIndicatorStyle] = useState<{
    left: number;
    width: number;
    opacity: number;
  }>({ left: 9, width: 74, opacity: 0 });

  const isHome = location.pathname === '/';
  const isAbout = location.pathname === '/about';
  const isSettings = location.pathname === '/settings';

  const [dockAnimActive, setDockAnimActive] = useState(() => isHome && !hasPlayedEntrance());

  useEffect(() => {
    if (!isHome && dockAnimActive) {
      setDockAnimActive(false);
      return;
    }
    if (dockAnimActive) {
      const timer = setTimeout(() => {
        setDockAnimActive(false);
      }, 3100);
      return () => clearTimeout(timer);
    }
  }, [dockAnimActive, isHome]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const activeBtn = container.querySelector<HTMLElement>('.floating-nav-btn.active');
    if (activeBtn) {
      setIndicatorStyle({
        left: activeBtn.offsetLeft,
        width: activeBtn.offsetWidth,
        opacity: 1,
      });
    } else {
      setIndicatorStyle((prev) => ({ ...prev, opacity: 0 }));
    }
  }, [location.pathname]);

  return (
    <nav
      className={`floating-nav-wrapper ${dockAnimActive ? 'home-page-dock-anim' : ''}`}
      aria-label="Primary navigation"
    >
      <div ref={containerRef} className="floating-nav-container">
        <div
          className="floating-nav-indicator"
          style={{
            left: `${indicatorStyle.left}px`,
            width: `${indicatorStyle.width}px`,
            opacity: indicatorStyle.opacity,
          }}
          aria-hidden="true"
        />

        <Link
          to="/"
          className={`floating-nav-btn ${isHome ? 'active' : ''}`}
          title="Home"
        >
          <NavHomeIcon className="floating-nav-icon" />
          <span className="floating-nav-label">home</span>
        </Link>

        <Link
          to="/about"
          className={`floating-nav-btn ${isAbout ? 'active' : ''}`}
          title="About OpenSuite"
        >
          <NavAboutIcon className="floating-nav-icon" />
          <span className="floating-nav-label">about</span>
        </Link>

        <Link
          to="/settings"
          className={`floating-nav-btn ${isSettings ? 'active' : ''}`}
          title="Settings"
        >
          <NavSettingsIcon className="floating-nav-icon" />
          <span className="floating-nav-label">settings</span>
        </Link>
      </div>

      {/* Extension slot for contextual actions (e.g. mobile options circle) */}
      <div id="floating-nav-extra-slot" className="floating-nav-extra-slot" />
    </nav>
  );
};
